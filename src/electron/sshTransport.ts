import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { createServer, isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { DiagnosticCheck, RouteTelemetry, SshRoute } from '../shared/types'
import { isPort } from './profileValidation'

export class ConnectionFailure extends Error {
  constructor(readonly check: DiagnosticCheck) { super(check.message) }
}

export const check = (id: string, label: string, status: DiagnosticCheck['status'], message: string): DiagnosticCheck =>
  ({ id, label, status, message })

export const failure = (id: string, label: string, message: string): ConnectionFailure =>
  new ConnectionFailure(check(id, label, 'failed', message))

const leased = new Set<number>()

async function leasePort(signal: AbortSignal): Promise<number> {
  for (let attempt = 0; attempt < 128; attempt++) {
    signal.throwIfAborted()
    const port = randomInt(49152, 65536)
    if (leased.has(port)) continue
    const server = createServer()
    const available = await new Promise<boolean>(resolve => {
      server.once('error', () => resolve(false))
      server.listen({ port, host: '127.0.0.1', exclusive: true }, () => server.close(() => resolve(true)))
    })
    if (available && !leased.has(port)) {
      leased.add(port)
      return port
    }
  }
  throw failure('forwarding', 'Tunnel forwarding', 'No ephemeral loopback port could be allocated.')
}

function destination(value: string): string {
  if (isIP(value) === 6) return value
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value)) {
    throw failure('route', 'Route reachability', 'SSH route has an invalid host or alias.')
  }
  return value
}

function sourceIp(route: SshRoute): string | undefined {
  if (route.bindSourceIp) return route.bindSourceIp
  if (!route.autoBindTailscale) return undefined
  return Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    /tailscale/i.test(name) ? addresses ?? [] : [])
    .find(address => address.family === 'IPv4' && !address.internal)?.address
}

function sshArgs(route: SshRoute, bind: string | undefined, forward?: Forward): string[] {
  const args = ['-v', '-T', '-o', 'ConnectTimeout=30', '-o', 'ServerAliveInterval=20',
    '-o', 'ServerAliveCountMax=6', '-o', 'TCPKeepAlive=no', '-o', 'BatchMode=yes',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'Compression=no',
    '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'PermitLocalCommand=no',
    '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'RemoteCommand=none', '-o', 'SessionType=default',
    '-o', 'RequestTTY=no']
  if (route.expectedHostKeyFingerprint?.startsWith('MD5:')) args.push('-o', 'FingerprintHash=md5')
  if (route.mode === 'explicit') {
    args.push('-F', 'none', '-p', String(route.port ?? 22))
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*[$]?$/.test(route.username)) {
      throw failure('route', 'Route reachability', 'SSH route has an invalid username.')
    }
    args.push('-l', route.username)
    if (route.auth.kind === 'keyFile') {
      if (/[\r\n\0]/.test(route.auth.keyPath)) throw failure('auth', 'SSH authentication and host key', 'Invalid SSH key path.')
      args.push('-i', route.auth.keyPath, '-o', 'IdentitiesOnly=yes')
    } else args.push('-o', 'IdentityFile=none')
  }
  if (bind) args.push('-b', bind)
  if (forward) {
    const remote = destination(forward.host)
    if (!isPort(forward.port)) throw failure('forwarding', 'Tunnel forwarding', 'Invalid remote port.')
    args.push('-L', '127.0.0.1:' + forward.localPort + ':' + (isIP(remote) === 6 ? '[' + remote + ']' : remote) + ':' + forward.port)
  }
  return [...args, '--', destination(route.mode === 'explicit' ? route.host : route.sshConfigAlias)]
}

interface Target { host: string; port: number }
interface Forward extends Target { localPort: number }
export interface Transport {
  port?: number
  bind?: string
  child: ChildProcessWithoutNullStreams
  telemetry: RouteTelemetry
  close(): void
}

function sshFailure(stderr: string): ConnectionFailure {
  if (/address already in use|cannot listen to port|could not request local forwarding/i.test(stderr))
    return failure('forwarding', 'Tunnel forwarding', 'SSH could not reserve its loopback listener.')
  if (/host key|permission denied|authentication|bad owner/i.test(stderr))
    return failure('auth', 'SSH authentication and host key', 'Verify the trusted host key and SSH credentials.')
  return failure('route', 'Route reachability', 'OpenSSH could not establish the configured route.')
}

function verifyFingerprint(route: SshRoute, stderr: string): void {
  if (route.expectedHostKeyFingerprint === undefined) return
  const match = /Server host key: [^\s]+ ([^\s]+)/.exec(stderr)
  if (route.expectedHostKeyFingerprint !== match?.[1]) {
    throw failure('auth', 'SSH authentication and host key', 'The trusted SSH host key fingerprint did not match.')
  }
}

function spawnSsh(route: SshRoute, bind: string | undefined, command: string, forward?: Forward) {
  return spawn('ssh', [...sshArgs(route, bind, forward), command], { windowsHide: true })
}

async function readyTransport(route: SshRoute, bind: string | undefined, signal: AbortSignal, forward?: Forward): Promise<Transport> {
  signal.throwIfAborted()
  const marker = randomBytes(24).toString('hex')
  // OpenSSH creates requested listeners before opening the authenticated remote session.
  const child = spawnSsh(route, bind, "printf '%s\\n' '" + marker + "'; exec cat >/dev/null", forward)
  const started = Date.now()
  let stdout = ''
  let stderr = ''
  let markerSeen = false
  const close = () => { child.stdin.destroy(); child.kill() }
  child.stdin.on('error', () => {})
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => done(markerSeen
      ? failure('auth', 'SSH authentication and host key', 'The SSH host key fingerprint could not be verified.')
      : failure('route', 'Route reachability', 'The SSH handshake timed out.')), 35000)
    const abort = () => done(signal.reason)
    const onClose = () => done(sshFailure(stderr))
    const onError = () => done(failure('route', 'Route reachability', 'OpenSSH could not be started.'))
    const tryReady = () => {
      if (!markerSeen || (route.expectedHostKeyFingerprint && !/Server host key: [^\r\n]+[\r\n]/.test(stderr))) return
      try { verifyFingerprint(route, stderr); done() } catch (error) { done(error) }
    }
    const onData = (chunk: Buffer) => {
      stdout = (stdout + chunk.toString('utf8')).slice(-16384)
      markerSeen ||= stdout.split(/\r?\n/).slice(0, -1).includes(marker)
      tryReady()
    }
    const onStderr = (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-32768)
      tryReady()
    }
    function done(error?: unknown) {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      child.removeListener('close', onClose)
      child.stdout.removeListener('data', onData)
      child.stderr.removeListener('data', onStderr)
      child.stderr.resume()
      child.stdout.resume()
      if (error !== undefined) { close(); reject(error) }
      else resolve()
    }
    child.stderr.on('data', onStderr)
    child.stdout.on('data', onData)
    child.once('error', onError)
    child.once('close', onClose)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
  const telemetry: RouteTelemetry = { routeId: route.id, path: route.kind === 'tailscale' ? 'unknown' : 'direct', latencyMs: Date.now() - started }
  return { port: forward?.localPort, bind, child, telemetry, close }
}

export async function openTransport(route: SshRoute, signal: AbortSignal, target?: Target): Promise<Transport> {
  const preferred = sourceIp(route)
  for (const bind of preferred ? [preferred, undefined] : [undefined]) {
    for (let attempt = 0; attempt < (target ? 4 : 1); attempt++) {
      const port = target ? await leasePort(signal) : undefined
      try {
        const transport = await readyTransport(route, bind, signal, target && port ? { ...target, localPort: port } : undefined)
        if (port) transport.child.once('close', () => { leased.delete(port) })
        return transport
      } catch (error) {
        if (port) leased.delete(port)
        if (signal.aborted) throw error
        if (error instanceof ConnectionFailure && error.check.id === 'forwarding' && attempt < 3) continue
        if (!bind || (error instanceof ConnectionFailure && error.check.id === 'auth')) throw error
        break
      }
    }
  }
  throw failure('route', 'Route reachability', 'SSH route could not be opened.')
}

export async function readBootstrap(route: SshRoute, bind: string | undefined, command: string, signal: AbortSignal): Promise<string> {
  // The locked field is a remote executable and optional literal arguments.
  if (!/^\/[A-Za-z0-9_./-]+(?: +[A-Za-z0-9_./:@+=,-]+)*$/.test(command)) {
    throw failure('bootstrap', 'Session bootstrap', 'Use an absolute helper path with literal arguments.')
  }
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawnSsh(route, bind, command)
    let output = ''
    let stderr = ''
    const abort = () => finish(signal.reason)
    const timer = setTimeout(() => finish(failure('bootstrap', 'Session bootstrap', 'The remote helper timed out.')), 35000)
    function finish(error?: unknown) {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      if (error !== undefined) { child.kill(); reject(error) }
      else resolve(output)
    }
    child.stdin.end()
    child.stdin.on('error', () => {})
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8')
      if (output.length > 8192) finish(failure('bootstrap', 'Session bootstrap', 'The remote helper returned an oversized frame.'))
    })
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-32768) })
    child.once('error', () => finish(failure('bootstrap', 'Session bootstrap', 'OpenSSH could not start the remote helper.')))
    child.once('close', code => {
      try {
        verifyFingerprint(route, stderr)
        if (code !== 0) throw failure('bootstrap', 'Session bootstrap', 'The remote helper did not complete successfully.')
        finish()
      } catch (error) { finish(error) }
    })
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}

export async function tailscalePath(route: SshRoute): Promise<RouteTelemetry['path']> {
  if (route.kind !== 'tailscale') return 'direct'
  if (route.mode !== 'explicit') return 'unknown'
  return new Promise(resolve => {
    execFile('tailscale', ['status', '--json'], { timeout: 2000, windowsHide: true }, (error, stdout) => {
      if (error) return resolve('unknown')
      try {
        const status = JSON.parse(stdout) as { Peer?: Record<string, { TailscaleIPs?: string[]; DNSName?: string; HostName?: string; CurAddr?: string; Relay?: string; Active?: boolean }> }
        const host = route.host.replace(/\.$/, '').toLowerCase()
        const peer = Object.values(status.Peer ?? {}).find(item => item.TailscaleIPs?.includes(host)
          || item.DNSName?.replace(/\.$/, '').toLowerCase() === host || item.HostName?.toLowerCase() === host)
        resolve(peer?.CurAddr ? 'direct' : peer?.Active && peer.Relay ? 'derp' : 'unknown')
      } catch { resolve('unknown') }
    })
  })
}
