import { request } from 'node:http'
import type {
  Capabilities, ConnectionDiagnosis, ConnectionState, DiagnosticCheck, Health, HostProfile, OpsConfig,
  OpsDaemonTest, SshRoute, SshRouteTest,
} from '../shared/types'
import type { ProfileStore } from './profileStore'
import { isId, isObject, isPort, validateOps, validateRoute } from './profileValidation'
import { check, ConnectionFailure, failure, openTransport, readBootstrap, tailscalePath, type Target, type Transport } from './sshTransport'

const steps = [
  ['route', 'Route reachability'], ['auth', 'SSH authentication and host key'], ['forwarding', 'Tunnel forwarding'],
  ['bootstrap', 'Session bootstrap'], ['health', 'Daemon /v1/health'], ['capabilities', 'Daemon /v1/capabilities'],
] as const

type Step = typeof steps[number][0]
type Checks = Map<string, DiagnosticCheck>

function report(checks: Checks, id: Step, status: DiagnosticCheck['status'], message: string): void {
  const [, label] = steps.find(step => step[0] === id)!
  checks.set(id, check(id, label, status, message))
}

function recordFailure(checks: Checks, error: unknown): DiagnosticCheck {
  const diagnostic = error instanceof ConnectionFailure ? error.check
    : check('route', 'Route reachability', 'failed', 'The connection could not be established.')
  if (diagnostic.id === 'auth') report(checks, 'route', 'passed', 'The remote SSH server answered.')
  checks.set(diagnostic.id, diagnostic)
  return diagnostic
}

export interface OpsEndpoint {
  port: number
  token: string
  expectedHostId?: string
  identity: 'unknown' | 'verified' | 'mismatch'
  signal: AbortSignal
}

export interface PanelLease {
  port: number
  signal: AbortSignal
  release(): void
}

type PanelForwardKey = `embed:${string}` | `ext:${string}`

function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    void pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

interface Session {
  profile: HostProfile
  controller: AbortController
  checks: Checks
  promise?: Promise<Transport>
  transport?: Transport
  route?: SshRoute
  forwards: Map<string, { pending: Promise<Transport>; controller: AbortController }>
  panels: Map<PanelForwardKey, AbortController>
  endpoint?: Promise<OpsEndpoint>
  opsForward?: Transport
  endpointController?: AbortController
}

async function probe(endpoint: OpsEndpoint, step: 'health' | 'capabilities'): Promise<unknown> {
  try {
    const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: endpoint.port, path: '/v1/' + step, agent: false,
        headers: { Authorization: 'Bearer ' + endpoint.token, Accept: 'application/json' },
        signal: AbortSignal.any([endpoint.signal, AbortSignal.timeout(10000)]),
      }, resolve)
      req.once('error', reject)
      req.end()
    })
    if (response.statusCode !== 200) {
      response.destroy()
      throw failure(step, 'Daemon /v1/' + step, response.statusCode === 401
        ? 'The daemon rejected the bearer credential.' : 'The daemon returned an unsuccessful response.')
    }
    let size = 0
    const chunks: Buffer[] = []
    for await (const chunk of response as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > 1024 * 1024) throw new Error('Oversized diagnostic response.')
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch (error) {
    if (error instanceof ConnectionFailure) throw error
    throw failure(step, 'Daemon /v1/' + step, 'The daemon did not respond successfully over the SSH tunnel.')
  }
}

export function verifyIdentity(value: unknown, endpoint: OpsEndpoint): void {
  if (!endpoint.expectedHostId) return
  if (!isObject(value) || value.hostId !== endpoint.expectedHostId) {
    endpoint.identity = 'mismatch'
    throw failure('health', 'Daemon /v1/health', 'The daemon host identity did not match.')
  }
  endpoint.identity = 'verified'
}

export function verifyHealth(value: unknown, endpoint: OpsEndpoint): Health {
  if (!isObject(value) || value.apiVersion !== 'v1' || !isId(value.hostId)
      || typeof value.daemonVersion !== 'string' || !value.daemonVersion || !['ok', 'degraded'].includes(String(value.status))) {
    throw failure('health', 'Daemon /v1/health', 'The daemon returned an invalid v1 health response.')
  }
  verifyIdentity(value, endpoint)
  return value as unknown as Health
}

const capabilityKeys = ['status', 'services', 'documents', 'memory', 'model', 'agentConfig',
  'media', 'messaging', 'logs', 'backups', 'hostShutdown']

function verifyCapabilities(value: unknown): Capabilities {
  if (isObject(value) && isObject(value.modules) && Array.isArray(value.logSources)) {
    const modules = value.modules
    if (capabilityKeys.every(key => {
      const item = modules[key]
      return isObject(item) && (item.available === true || (item.available === false
        && ['disabled', 'not_configured', 'unsupported', 'temporarily_unavailable'].includes(String(item.reasonCode))))
    }) && value.logSources.every(item => isObject(item) && isId(item.id) && typeof item.label === 'string'
      && ['systemd', 'docker', 'file'].includes(String(item.provider)))) return value as unknown as Capabilities
  }
  throw failure('capabilities', 'Daemon /v1/capabilities', 'The daemon returned invalid capability data.')
}

export class SshManager {
  private readonly sessions = new Map<string, Session>()
  private readonly states = new Map<string, ConnectionState>()

  constructor(private readonly profiles: ProfileStore, private readonly changed: (state: ConnectionState) => void) {}

  get(id: string): ConnectionState {
    const profile = this.profiles.require(id)
    const demo = this.profiles.demo?.hosts[profile.id as keyof NonNullable<ProfileStore['demo']>['hosts']]
    return (profile.isDemo ? demo?.connection : this.states.get(id)) ?? {
      profileId: id, phase: 'disconnected', ssh: 'disconnected', ops: 'disconnected', updatedAt: new Date().toISOString(),
    }
  }

  private set(id: string, patch: Partial<ConnectionState>): ConnectionState {
    const state = { ...this.get(id), ...patch, updatedAt: new Date().toISOString() }
    const previous = this.get(id)
    if (state.phase === previous.phase && state.ssh === previous.ssh && state.ops === previous.ops
      && state.message === previous.message && state.route === previous.route) return previous
    this.states.set(id, state)
    this.changed(state)
    return state
  }

  private makeSession(profile: HostProfile): Session {
    return { profile, controller: new AbortController(), checks: new Map(), forwards: new Map(), panels: new Map() }
  }

  private stop(session: Session): void {
    session.controller.abort()
    session.endpointController?.abort()
    session.transport?.close()
    for (const forward of session.forwards.values()) {
      forward.controller.abort()
      void forward.pending.then(transport => transport.close(), () => {})
    }
  }

  private connect(id: string): Session {
    const existing = this.sessions.get(id)
    if (existing) return existing
    const session = this.makeSession(this.profiles.require(id))
    if (session.profile.isDemo) throw new Error('Demo profiles use simulated connections.')
    this.sessions.set(id, session)
    this.set(id, { phase: 'connecting', ssh: 'connecting', ops: 'disconnected', route: undefined, message: undefined })
    session.promise = this.connectRoute(session)
    void session.promise.catch(() => {})
    return session
  }

  private async connectRoute(session: Session): Promise<Transport> {
    const { profile, controller, checks } = session
    const multiplex: Target[] = []
    if (profile.ops?.enabled) {
      multiplex.push({ host: profile.ops.remoteHost ?? '127.0.0.1', port: profile.ops.remotePort ?? 18090 })
    }
    if (profile.modules?.panels) {
      for (const panel of profile.panels ?? []) {
        if (panel.kind === 'ssh-forward') multiplex.push({ host: panel.remoteHost, port: panel.remotePort })
      }
    }
    let last: unknown = failure('route', 'Route reachability', 'No SSH route is configured.')
    try {
      for (const route of profile.routes) {
        try {
          controller.signal.throwIfAborted()
          const transport = await openTransport(route, controller.signal, undefined, multiplex.length ? multiplex : undefined)
          if (controller.signal.aborted) {
            transport.close()
            controller.signal.throwIfAborted()
          }
          transport.child.once('close', () => {
            if (this.sessions.get(profile.id) !== session) return
            this.sessions.delete(profile.id)
            this.stop(session)
            this.set(profile.id, { phase: 'error', ssh: 'error', ops: 'disconnected', message: 'The SSH transport closed.' })
          })
          session.route = route
          session.transport = transport
          report(checks, 'route', 'passed', 'The remote SSH server answered.')
          report(checks, 'auth', 'passed', 'OpenSSH authenticated with a trusted host key.')
          this.set(profile.id, {
            phase: profile.ops.enabled ? 'connecting' : 'connected', ssh: 'connected', route: transport.telemetry,
          })
          void tailscalePath(route).then(path => {
            if (this.sessions.get(profile.id) !== session || transport.telemetry.path === path) return
            transport.telemetry = { ...transport.telemetry, path }
            this.set(profile.id, { route: transport.telemetry })
          })
          return transport
        } catch (error) {
          last = error
          if (controller.signal.aborted) break
        }
      }
      throw last
    } catch (error) {
      if (!controller.signal.aborted) {
        const diagnostic = recordFailure(checks, error)
        this.set(profile.id, { phase: 'error', ssh: 'error', ops: 'disconnected', message: diagnostic.message })
        if (this.sessions.get(profile.id) === session) this.sessions.delete(profile.id)
      }
      throw error
    }
  }

  private forward(session: Session, key: string, host: string, port: number): Promise<Transport> {
    const existing = session.forwards.get(key)
    if (existing) return existing.pending
    const controller = new AbortController()
    const signal = AbortSignal.any([session.controller.signal, controller.signal])
    const pending = openTransport(session.route!, signal, { host, port })
    const forward = { pending, controller }
    session.forwards.set(key, forward)
    const forget = () => {
      if (session.forwards.get(key) === forward) session.forwards.delete(key)
    }
    void pending.then(transport => transport.child.once('close', forget), forget)
    return pending
  }

  async panelPort(id: string, key: PanelForwardKey, host: string, port: number, cancel?: AbortSignal): Promise<PanelLease> {
    cancel?.throwIfAborted()
    const session = this.connect(id)
    const controller = new AbortController()
    const signal = AbortSignal.any([session.controller.signal, controller.signal, ...(cancel ? [cancel] : [])])
    let transport: Transport | undefined
    const release = () => {
      if (session.panels.get(key) === controller) session.panels.delete(key)
      signal.removeEventListener('abort', release)
      controller.abort()
      const forward = transport
      transport = undefined
      forward?.close()
    }
    session.panels.get(key)?.abort()
    session.panels.set(key, controller)
    signal.addEventListener('abort', release, { once: true })
    try {
      await abortable(session.promise!, signal)
      signal.throwIfAborted()
      const sharedPort = session.transport?.forwards?.get(host + ':' + port)
      if (sharedPort) {
        return { port: sharedPort, signal, release }
      }
      const pending = openTransport(session.route!, signal, { host, port }).then(forward => {
        if (signal.aborted) {
          forward.close()
          signal.throwIfAborted()
        }
        transport = forward
        forward.child.once('close', () => {
          transport = undefined
          release()
        })
        return forward
      })
      const forward = await abortable(pending, signal)
      signal.throwIfAborted()
      return { port: forward.port!, signal, release }
    } catch (error) {
      release()
      throw error
    }
  }

  private async credentials(route: SshRoute, base: Transport, ops: OpsConfig, signal: AbortSignal) {
    let port = ops.remotePort ?? 18090
    let hostId = ops.expectedHostId
    let token: string | null = null
    if (ops.tokenSource === 'stored-token') token = ops.storedTokenRef ? this.profiles.readToken(ops.storedTokenRef) : null
    else {
      const output = await readBootstrap(route, base.bind, ops.bootstrapCommand ?? '/usr/local/libexec/canto-ops-session', signal)
      let frame: unknown
      try { frame = JSON.parse(output) } catch { /* The helper emits one JSON frame. */ }
      if (!isObject(frame) || typeof frame.token !== 'string' || !isPort(frame.port) || !isId(frame.hostId)) {
        throw failure('bootstrap', 'Session bootstrap', 'The remote helper returned an invalid session frame.')
      }
      if ((ops.remotePort && ops.remotePort !== frame.port) || (hostId && hostId !== frame.hostId)) {
        throw failure('bootstrap', 'Session bootstrap', 'The session frame did not match the configured host identity or port.')
      }
      token = frame.token
      port = frame.port
      hostId = frame.hostId
    }
    if (!token || !/^[\x21-\x7e]{1,4096}$/.test(token)) {
      throw failure('bootstrap', 'Session bootstrap', 'No usable bearer credential is available.')
    }
    return { port, token, hostId }
  }

  endpoint(id: string): Promise<OpsEndpoint> {
    if (!this.profiles.require(id).ops.enabled) return Promise.reject(new Error('Ops is disabled for this profile.'))
    const session = this.connect(id)
    if (!session.endpoint) {
      const pending = this.openEndpoint(session)
      session.endpoint = pending
      void pending.catch(error => {
        if (session.endpoint === pending) session.endpoint = undefined
        if (session.controller.signal.aborted) return
        const diagnostic = recordFailure(session.checks, error)
        if (session.transport) this.markOps(id, undefined, false, diagnostic.message)
      })
    }
    return session.endpoint
  }

  private async openEndpoint(session: Session): Promise<OpsEndpoint> {
    const { profile, controller, checks } = session
    const base = (await session.promise)!
    const credentials = await this.credentials(session.route!, base, profile.ops, controller.signal)
    report(checks, 'bootstrap', 'passed', 'A bearer credential is available.')
    const opsHost = profile.ops.remoteHost ?? '127.0.0.1'
    const sharedOpsPort = base.forwards?.get(opsHost + ':' + credentials.port)
    let opsLocalPort: number
    if (sharedOpsPort) {
      opsLocalPort = sharedOpsPort
      session.endpointController?.abort()
      session.endpointController = new AbortController()
    } else {
      const forward = await this.forward(session, 'ops', opsHost, credentials.port)
      opsLocalPort = forward.port!
      session.endpointController?.abort()
      const endpointController = new AbortController()
      session.endpointController = endpointController
      if (session.opsForward !== forward) {
        session.opsForward = forward
        forward.child.once('close', () => {
          if (session.opsForward !== forward) return
          session.endpointController?.abort()
          session.opsForward = undefined
          session.endpoint = undefined
          if (!controller.signal.aborted) this.markOps(profile.id, undefined, false, 'The Ops tunnel closed.')
        })
      }
    }
    const signal = AbortSignal.any([controller.signal, session.endpointController.signal])
    report(checks, 'forwarding', 'passed', 'The authenticated SSH loopback listener is open.')
    return { port: opsLocalPort, token: credentials.token, expectedHostId: credentials.hostId, signal,
      identity: profile.ops.tokenSource === 'stored-token' && credentials.hostId ? 'unknown' : 'verified' }
  }

  markOps(id: string, endpoint: OpsEndpoint | undefined, healthy: boolean, message?: string): void {
    const session = this.sessions.get(id)
    if (!session?.transport || endpoint?.signal.aborted) return
    this.set(id, { phase: healthy ? 'connected' : 'degraded', ops: healthy ? 'connected' : 'degraded', message })
  }

  refreshToken(id: string, endpoint: OpsEndpoint): void {
    const session = this.sessions.get(id)
    if (!session || endpoint.signal.aborted || session.profile.ops.tokenSource !== 'session-bootstrap') return
    session.endpointController?.abort()
    session.endpoint = undefined
  }

  async diagnose(id: string): Promise<ConnectionDiagnosis> {
    const profile = this.profiles.require(id)
    if (profile.isDemo) {
      const state = this.get(id)
      return { state, checks: steps.map(([step, label]) => check(step, label,
        step === 'health' && state.ops === 'degraded' ? 'warning' : 'passed', 'Simulated by Demo Mode.')) }
    }
    if (!profile.routes.length && !profile.ops.enabled) {
      return { state: this.get(id), checks: steps.map(([step, label]) =>
        check(step, label, 'skipped', 'The profile uses direct panels without SSH or Ops.')) }
    }
    const session = this.connect(id)
    try {
      await session.promise
      if (profile.ops.enabled) {
        const endpoint = await this.endpoint(id)
        const result = await this.probeOps(endpoint, session.checks)
        if (result.ok) this.markOps(id, endpoint, result.health.status === 'ok',
          result.health.status === 'degraded' ? 'The daemon reported degraded health.' : undefined)
        else this.markOps(id, endpoint, false, result.error.message)
      }
    } catch (error) { if (!session.controller.signal.aborted) recordFailure(session.checks, error) }
    return { state: this.get(id), checks: steps.map(([step, label]) => session.checks.get(step)
      ?? check(step, label, 'skipped', 'This step was not reached or is disabled.')) }
  }

  private async probeOps(endpoint: OpsEndpoint, checks: Checks): Promise<OpsDaemonTest> {
    checks.delete('health')
    checks.delete('capabilities')
    try {
      const health = verifyHealth(await probe(endpoint, 'health'), endpoint)
      report(checks, 'health', health.status === 'ok' ? 'passed' : 'warning', 'The daemon returned its v1 health status.')
      const capabilities = verifyCapabilities(await probe(endpoint, 'capabilities'))
      report(checks, 'capabilities', 'passed', 'The daemon returned its capability flags.')
      return { ok: true, health, capabilities }
    } catch (error) { return { ok: false, error: recordFailure(checks, error) } }
  }

  async reconnect(id: string): Promise<ConnectionState> {
    const profile = this.profiles.require(id)
    if (profile.isDemo) {
      const host = this.profiles.demo!.hosts[id as keyof NonNullable<ProfileStore['demo']>['hosts']]
      host.connection = { ...host.connection, phase: host.health.status === 'ok' ? 'connected' : 'degraded',
        ssh: 'connected', ops: host.health.status === 'ok' ? 'connected' : 'degraded', updatedAt: new Date().toISOString() }
      this.changed(host.connection)
      return host.connection
    }
    this.disconnect(id)
    if (!profile.routes.length && !profile.ops.enabled) return this.get(id)
    return (await this.diagnose(id)).state
  }

  disconnect(id: string): ConnectionState {
    const profile = this.profiles.require(id)
    const session = this.sessions.get(id)
    if (session) { this.sessions.delete(id); this.stop(session) }
    if (profile.isDemo) {
      const host = this.profiles.demo!.hosts[id as keyof NonNullable<ProfileStore['demo']>['hosts']]
      host.connection = { profileId: id, phase: 'disconnected', ssh: 'disconnected', ops: 'disconnected', updatedAt: new Date().toISOString() }
      this.changed(host.connection)
      return host.connection
    }
    return this.set(id, { phase: 'disconnected', ssh: 'disconnected', ops: 'disconnected', route: undefined, message: undefined })
  }

  dispose(): void {
    for (const session of this.sessions.values()) this.stop(session)
    this.sessions.clear()
  }

  async testSshRoute(input: SshRoute): Promise<SshRouteTest> {
    const controller = new AbortController()
    let transport: Transport | undefined
    try {
      const route = validateRoute(input)
      transport = await openTransport(route, controller.signal)
      return { ok: true, route: { ...transport.telemetry, path: await tailscalePath(route) } }
    } catch (error) { return { ok: false, error: recordFailure(new Map(), error) } }
    finally { controller.abort(); transport?.close() }
  }

  async testOpsDaemon(input: SshRoute, config: OpsConfig): Promise<OpsDaemonTest> {
    const controller = new AbortController()
    let base: Transport | undefined
    let forward: Transport | undefined
    try {
      const route = validateRoute(input)
      const ops = validateOps(config)
      if (!ops.enabled) throw failure('bootstrap', 'Session bootstrap', 'Ops is disabled.')
      base = await openTransport(route, controller.signal)
      const credentials = await this.credentials(route, base, ops, controller.signal)
      forward = await openTransport(route, controller.signal, { host: ops.remoteHost ?? '127.0.0.1', port: credentials.port })
      return await this.probeOps({ port: forward.port!, token: credentials.token,
        expectedHostId: credentials.hostId, identity: 'unknown', signal: controller.signal }, new Map())
    } catch (error) { return { ok: false, error: recordFailure(new Map(), error) } }
    finally { controller.abort(); forward?.close(); base?.close() }
  }
}
