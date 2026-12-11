import { createHash, randomUUID } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { copyFile, link, mkdir, rm } from 'node:fs/promises'
import { Agent, request, type IncomingMessage } from 'node:http'
import { extname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { StringDecoder } from 'node:string_decoder'
import { setTimeout as delay } from 'node:timers/promises'
import { evaluateGuardrails } from '../shared/guardrails'
import type {
  ApiErrorCode, BackupProgress, BackupSummary, GuardrailTarget, HostExtensions, HostStatus, LogEntry,
  ProfileModules, ShortcutPrepareInput, ShortcutRunInput, Unsubscribe,
} from '../shared/types'
import type { InvokeApi } from './ipc'
import { DemoOps, required } from './demoOps'
import type { ProfileStore } from './profileStore'
import { isId, isObject } from './profileValidation'
import { redactPayload, redactText } from './redaction'
import { verifyHealth, verifyIdentity, type OpsEndpoint, type SshManager } from './sshManager'

type Methods = Pick<InvokeApi, 'host' | 'documents' | 'memory' | 'model' | 'media' | 'messaging' | 'shortcuts'>
type Verb = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
const jsonLimit = 48 * 1024 * 1024

class ApiResponseError extends Error {
  constructor(readonly status: number, code: ApiErrorCode | 'http_error') {
    const messages: Record<ApiErrorCode | 'http_error', string> = {
      invalid_request: 'The daemon rejected the request.', unauthorized: 'The daemon rejected the bearer credential.',
      forbidden: 'The host policy denied the operation.', not_found: 'The requested item was not found.',
      capability_unavailable: 'This capability is unavailable.', revision_conflict: 'The item changed. Refresh it and retry.',
      idempotency_conflict: 'The request identifier was already used for different inputs.',
      cooldown_active: 'The cooldown is active or an operation is already running.', approval_expired: 'The confirmation expired.',
      invalid_approval: 'The action confirmation is invalid.', unsupported_media_type: 'The media type is unsupported.',
      payload_too_large: 'The request is too large.', internal_error: 'The daemon could not complete the operation.',
      http_error: 'The daemon returned an unsuccessful response.',
    }
    super(code + ': ' + messages[code])
  }
}

const errorCodes: readonly string[] = ['invalid_request', 'unauthorized', 'forbidden', 'not_found', 'capability_unavailable',
  'revision_conflict', 'idempotency_conflict', 'cooldown_active', 'approval_expired', 'invalid_approval', 'unsupported_media_type',
  'payload_too_large', 'internal_error']

function query(path: string, key: string, values: readonly (string | number | undefined)[]): string {
  const params = new URLSearchParams()
  for (const value of values) if (value !== undefined) params.append(key, String(value))
  return params.size ? path + '?' + params.toString() : path
}

function item(path: string, id: string): string {
  if (!isId(id)) throw new Error('Invalid item ID.')
  return path + '/' + encodeURIComponent(id)
}

async function collect(response: IncomingMessage, limit = jsonLimit): Promise<Buffer> {
  const buffers: Buffer[] = []
  let size = 0
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > limit) throw new Error('The daemon response was too large.')
    buffers.push(chunk)
  }
  return Buffer.concat(buffers)
}

const legacyExtensions: HostExtensions = {
  apiVersion: 'v1',
  messaging: { allowCustomTarget: false, supportsMedia: false, supportedMediaKinds: [], supportsReply: false,
    supportsMention: false, supportsProactive: false, supportsReceipts: false },
  media: { writable: true, manifestFormat: 'canto' },
  shortcuts: { available: false, count: 0 },
}

interface Generation {
  endpoint: OpsEndpoint
  agent: Agent
  status?: { expires: number; pending: Promise<HostStatus> }
}

export class OpsClient implements Methods {
  private readonly demo: DemoOps
  private readonly generations = new Map<string, Generation>()
  private readonly waitThumbnail: Array<() => void> = []
  private activeThumbnails = 0

  constructor(private readonly profiles: ProfileStore, private readonly ssh: SshManager,
    private readonly downloadDir: () => string, private readonly progress: (progress: BackupProgress) => void,
    private readonly approve: (messages: string[]) => Promise<boolean>) {
    this.demo = new DemoOps(profiles)
  }

  private isDemo(id: string, module?: keyof ProfileModules): boolean {
    const profile = this.profiles.require(id)
    if (module && !(profile.modules[module] ?? module === 'shortcuts')) throw new Error('This module is disabled for the profile.')
    return profile.isDemo === true
  }

  private async guard(id: string, target: GuardrailTarget, text: string, confirmAction = false): Promise<void> {
    if (typeof text !== 'string') throw new Error('Invalid input text.')
    const result = evaluateGuardrails(this.profiles.require(id).guardrails, target, text)
    if (result.blockedBy.length) throw new Error(redactText(result.blockedBy[0].message))
    if (result.approvalsRequired.length && (target !== 'actions' || confirmAction)
      && !await this.approve(result.approvalsRequired.map(rule => redactText(rule.message)))) {
      throw new Error('The operation was not approved.')
    }
  }

  private async generation(id: string): Promise<Generation> {
    const endpoint = await this.ssh.endpoint(id)
    const existing = this.generations.get(id)
    if (existing?.endpoint === endpoint) return existing
    const generation = { endpoint, agent: new Agent({ keepAlive: true, maxSockets: 4 }) }
    this.generations.set(id, generation)
    endpoint.signal.addEventListener('abort', () => {
      generation.agent.destroy()
      if (this.generations.get(id) === generation) this.generations.delete(id)
    }, { once: true })
    if (endpoint.signal.aborted) {
      generation.agent.destroy()
      this.generations.delete(id)
      endpoint.signal.throwIfAborted()
    }
    return generation
  }

  private async response(id: string, generation: Generation, method: Verb, path: string, data?: unknown,
    mode: 'json' | 'download' | 'logs' = 'json', cancel?: AbortSignal, idempotencyKey?: string): Promise<IncomingMessage> {
    const { endpoint, agent } = generation
    const payload = data === undefined ? undefined : JSON.stringify(data)
    const combined = cancel ? AbortSignal.any([endpoint.signal, cancel]) : endpoint.signal
    const jsonTimeout = method === 'POST' && path.split('?')[0] === '/v1/messaging/send' ? 45000 : 10000
    const signal = mode === 'json' ? AbortSignal.any([combined, AbortSignal.timeout(jsonTimeout)]) : combined
    const headers: Record<string, string | number> = {
      Authorization: 'Bearer ' + endpoint.token, Accept: mode === 'logs' ? 'text/event-stream' : mode === 'download'
        ? 'application/octet-stream' : 'application/json',
    }
    if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey
    if (payload !== undefined) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = Buffer.byteLength(payload)
    }
    try {
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        const req = request({ hostname: '127.0.0.1', port: endpoint.port, method, path, headers, signal,
          agent: mode === 'logs' ? false : agent }, resolve)
        req.on('error', reject)
        // SSE heartbeats and long downloads may outlive a JSON request.
        req.setTimeout(mode === 'json' ? jsonTimeout : 45000, () => req.destroy(new Error('Ops response timed out.')))
        req.end(payload)
      })
      const status = response.statusCode ?? 0
      if (status < 200 || status >= 300) {
        let code: ApiErrorCode | 'http_error' = 'http_error'
        try {
          const body: unknown = JSON.parse((await collect(response, 65536)).toString('utf8'))
          if (isObject(body) && typeof body.code === 'string' && errorCodes.includes(body.code)) code = body.code as ApiErrorCode
        } catch { response.destroy() }
        if (status === 401 || status >= 500) this.ssh.markOps(id, endpoint, false, 'The Ops API could not complete a request.')
        if (status === 401) this.ssh.refreshToken(id, endpoint)
        throw new ApiResponseError(status, code)
      }
      return response
    } catch (error) {
      if (error instanceof ApiResponseError) throw error
      if (!combined.aborted) this.ssh.markOps(id, endpoint, false, 'The Ops API timed out or could not be reached.')
      throw new Error('The Ops API connection was interrupted.')
    }
  }

  private async json<T>(id: string, method: Verb, path: string, data?: unknown, supplied?: Generation,
    idempotencyKey?: string): Promise<T> {
    const generation = supplied ?? await this.generation(id)
    if (method !== 'GET' && generation.endpoint.identity !== 'verified') {
      await this.json(id, 'GET', '/v1/health', undefined, generation)
    }
    if (generation.endpoint.identity === 'mismatch' && path !== '/v1/health' && path !== '/v1/status') {
      throw new Error('The daemon host identity did not match.')
    }
    const response = await this.response(id, generation, method, path, data, 'json', undefined, idempotencyKey)
    try {
      let result: unknown
      if (response.statusCode !== 204) result = JSON.parse((await collect(response)).toString('utf8'))
      else response.resume()
      if (path === '/v1/health') {
        const health = verifyHealth(result, generation.endpoint)
        this.ssh.markOps(id, generation.endpoint, health.status === 'ok',
          health.status === 'degraded' ? 'The daemon reported degraded health.' : undefined)
      } else {
        if (path === '/v1/status') verifyIdentity(result, generation.endpoint)
        this.ssh.markOps(id, generation.endpoint, true)
      }
      const token = generation.endpoint.token
      if (path.startsWith('/v1/shortcuts/') && isObject(result) && isObject(result.output)
          && typeof result.output.value === 'string') {
        // The daemon redacts bounded stdout. Keep large output out of desktop metadata redaction.
        const { value, ...output } = result.output
        const metadata = redactPayload({ ...result, output }, [token]) as { output: Record<string, unknown> }
        return { ...metadata, output: { ...metadata.output, value: token ? value.replaceAll(token, '[redacted]') : value } } as T
      }
      return redactPayload(result, [token]) as T
    } catch {
      this.ssh.markOps(id, generation.endpoint, false, 'The Ops API returned an invalid response.')
      throw new Error('The Ops API returned an invalid or incomplete response.')
    }
  }

  private async status(id: string): Promise<HostStatus> {
    const generation = await this.generation(id)
    if (generation.status && generation.status.expires > Date.now()) return generation.status.pending
    const pending = this.json<HostStatus>(id, 'GET', '/v1/status', undefined, generation)
    const cache = { expires: Infinity, pending }
    generation.status = cache
    void pending.then(() => { cache.expires = Date.now() + 10000 }, () => {
      if (generation.status === cache) generation.status = undefined
    })
    return pending
  }

  private async thumbnail<T>(work: () => Promise<T>): Promise<T> {
    if (this.activeThumbnails < 2) this.activeThumbnails++
    else await new Promise<void>(resolve => this.waitThumbnail.push(resolve))
    try { return await work() }
    finally {
      const next = this.waitThumbnail.shift()
      if (next) next()
      else this.activeThumbnails--
    }
  }

  host: Methods['host'] = {
    getHealth: async id => this.isDemo(id) ? this.demo.host.getHealth(id) : this.json(id, 'GET', '/v1/health'),
    getCapabilities: async id => this.isDemo(id) ? this.demo.host.getCapabilities(id) : this.json(id, 'GET', '/v1/capabilities'),
    getExtensions: async id => {
      if (this.isDemo(id)) return this.demo.host.getExtensions(id)
      try { return await this.json(id, 'GET', '/v1/extensions') }
      catch (error) {
        if (error instanceof ApiResponseError && error.status === 404) return legacyExtensions
        throw error
      }
    },
    getStatus: async id => this.isDemo(id) ? this.demo.host.getStatus(id) : this.status(id),
    prepareAction: async (id, action) => {
      if (!isObject(action) || !['service.start', 'service.stop', 'service.restart', 'host.shutdown', 'backup.create'].includes(action.kind)
        || (action.kind.startsWith('service.') ? !isId(action.serviceId) : action.serviceId !== undefined))
        throw new Error('Invalid action.')
      const demo = this.isDemo(id, action.kind.startsWith('service.') ? 'services' : action.kind === 'backup.create' ? 'backups' : undefined)
      await this.guard(id, 'actions', [action.kind, action.serviceId].filter(Boolean).join(' '))
      return demo ? this.demo.host.prepareAction(id, action) : this.json(id, 'POST', '/v1/actions/prepare', action)
    },
    commitAction: async (id, job, ackNonce) => {
      if (typeof ackNonce !== 'string' || !ackNonce) throw new Error('Invalid action confirmation.')
      if (this.isDemo(id)) return this.demo.host.commitAction(id, job, ackNonce)
      const generation = await this.generation(id)
      const result = await this.json<Awaited<ReturnType<Methods['host']['commitAction']>>>(id, 'POST', item('/v1/actions', job) + '/commit', { ackNonce }, generation)
      generation.status = undefined
      return result
    },
    getJob: async (id, job) => this.isDemo(id) ? this.demo.host.getJob(id, job) : this.json(id, 'GET', item('/v1/jobs', job)),
  }

  documents: Methods['documents'] = {
    list: async id => this.isDemo(id, 'documents') ? this.demo.documents.list(id) : this.json(id, 'GET', '/v1/documents'),
    get: async (id, doc) => this.isDemo(id, 'documents') ? this.demo.documents.get(id, doc) : this.json(id, 'GET', item('/v1/documents', doc)),
    save: async (id, doc, revision, content) => {
      await this.guard(id, 'documents', content)
      return this.isDemo(id, 'documents') ? this.demo.documents.save(id, doc, revision, content)
        : this.json(id, 'PUT', item('/v1/documents', doc), { revision, content })
    },
  }

  memory: Methods['memory'] = {
    tree: async (id, parent) => this.isDemo(id, 'memory') ? this.demo.memory.tree(id, parent)
      : this.json(id, 'GET', query('/v1/memory/tree', 'parentId', [parent])),
    read: async (id, file) => this.isDemo(id, 'memory') ? this.demo.memory.read(id, file)
      : this.json(id, 'GET', item('/v1/memory/files', file)),
    history: async (id, limit) => this.isDemo(id, 'memory') ? this.demo.memory.history(id, limit)
      : this.json(id, 'GET', query('/v1/memory/history', 'limit', [limit])),
    diff: async (id, hash) => this.isDemo(id, 'memory') ? this.demo.memory.diff(id, hash)
      : this.json(id, 'GET', query('/v1/memory/diff', 'commitHash', [hash])),
  }

  model: Methods['model'] = {
    get: async id => this.isDemo(id, 'model') ? this.demo.model.get(id) : this.json(id, 'GET', '/v1/model'),
    switchPreset: async (id, revision, presetId) => this.isDemo(id, 'model') ? this.demo.model.switchPreset(id, revision, presetId)
      : this.json(id, 'PATCH', '/v1/model', { revision, presetId }),
    getAgentConfig: async id => this.isDemo(id, 'model') ? this.demo.model.getAgentConfig(id) : this.json(id, 'GET', '/v1/agent-config'),
    patchAgentConfig: async (id, revision, changes, restartServiceId) => {
      if (restartServiceId !== undefined) {
        if (!isId(restartServiceId)) throw new Error('Invalid service ID.')
        this.isDemo(id, 'services')
        await this.guard(id, 'actions', 'service.restart ' + restartServiceId)
      }
      return this.isDemo(id, 'model') ? this.demo.model.patchAgentConfig(id, revision, changes, restartServiceId)
        : this.json(id, 'PATCH', '/v1/agent-config', { revision, changes, restartServiceId })
    },
  }

  media: Methods['media'] = {
    list: async id => this.isDemo(id, 'media') ? this.demo.media.list(id) : this.json(id, 'GET', '/v1/media'),
    thumbnail: async (id, media, revision) => this.thumbnail(async () => {
      const result = this.isDemo(id, 'media') ? await this.demo.media.thumbnail(id, media, revision)
        : await this.json<Awaited<ReturnType<Methods['media']['thumbnail']>>>(id, 'GET', query(item('/v1/media', media) + '/thumbnail', 'revision', [revision]))
      if (typeof result.dataUrl !== 'string' || !/^data:image\/(?:png|jpeg|webp|gif|svg\+xml)[;,]/.test(result.dataUrl)) {
        throw new Error('Invalid media thumbnail.')
      }
      return result
    }),
    upload: async (id, meta) => this.isDemo(id, 'media') ? this.demo.media.upload(id, meta) : this.json(id, 'POST', '/v1/media', meta),
    update: async (id, media, patch) => this.isDemo(id, 'media') ? this.demo.media.update(id, media, patch)
      : this.json(id, 'PATCH', item('/v1/media', media), patch),
    remove: async (id, media) => this.isDemo(id, 'media') ? this.demo.media.remove(id, media)
      : this.json(id, 'DELETE', item('/v1/media', media)),
  }

  messaging: Methods['messaging'] = {
    conversations: async id => this.isDemo(id, 'messaging') ? this.demo.messaging.conversations(id)
      : this.json(id, 'GET', '/v1/messaging/conversations?view=rich'),
    send: async (id, input) => {
      if (!isObject(input) || (input.text !== undefined && typeof input.text !== 'string')
          || (input.kind !== 'media' && !input.text)) throw new Error('A message must contain text or media.')
      if (input.text) await this.guard(id, 'messaging', input.text)
      if (this.isDemo(id, 'messaging')) return this.demo.messaging.send(id, input)
      const { idempotencyKey, ...payload } = input
      if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(idempotencyKey))) {
        throw new Error('Invalid idempotency key.')
      }
      // Legacy daemons ignore the query and accept exactly the original text payload.
      if (payload.kind === 'text') delete payload.kind
      if (payload.proactive === false) delete payload.proactive
      return this.json(id, 'POST', '/v1/messaging/send?view=rich', payload, undefined, idempotencyKey)
    },
  }

  private async guardShortcut(id: string, shortcutId: string, input: ShortcutPrepareInput | ShortcutRunInput, run: boolean) {
    if (!isObject(input) || (input.params !== undefined && !isObject(input.params))) throw new Error('Invalid shortcut inputs.')
    await this.guard(id, 'actions', shortcutId, run)
    for (const value of Object.values(input.params ?? {})) {
      if (typeof value === 'string') await this.guard(id, 'messaging', value)
      else if (typeof value !== 'boolean') throw new Error('Invalid shortcut parameter.')
    }
  }

  shortcuts: Methods['shortcuts'] = {
    list: async id => {
      if (this.isDemo(id, 'shortcuts')) return this.demo.shortcuts.list(id)
      try { return await this.json(id, 'GET', '/v1/shortcuts') }
      catch (error) {
        if (error instanceof ApiResponseError && error.status === 404) return []
        throw error
      }
    },
    prepare: async (id, shortcut, input = {}) => {
      const demo = this.isDemo(id, 'shortcuts')
      const path = item('/v1/shortcuts', shortcut) + '/prepare'
      await this.guardShortcut(id, shortcut, input, false)
      return demo ? this.demo.shortcuts.prepare(id, shortcut, input) : this.json(id, 'POST', path, input)
    },
    run: async (id, shortcut, input = {}) => {
      const demo = this.isDemo(id, 'shortcuts')
      const path = item('/v1/shortcuts', shortcut) + '/run'
      await this.guardShortcut(id, shortcut, input, true)
      return demo ? this.demo.shortcuts.run(id, shortcut, input) : this.json(id, 'POST', path, input)
    },
    getRun: async (id, run) => this.isDemo(id, 'shortcuts') ? this.demo.shortcuts.getRun(id, run)
      : this.json(id, 'GET', item('/v1/shortcuts/runs', run)),
  }

  async listBackups(id: string): Promise<BackupSummary[]> {
    return this.isDemo(id, 'backups') ? this.demo.get(id).backups : this.json(id, 'GET', '/v1/backups')
  }

  async prepareBackup(id: string): ReturnType<InvokeApi['backups']['create']> {
    await this.guard(id, 'actions', 'backup.create')
    return this.isDemo(id, 'backups') ? this.demo.prepare(id, { kind: 'backup.create' }) : this.json(id, 'POST', '/v1/backups')
  }

  async download(id: string, backupId: string): ReturnType<InvokeApi['backups']['download']> {
    const demo = this.isDemo(id, 'backups')
    const backups = await this.listBackups(id)
    const backup = required(backups.find(entry => entry.id === backupId), 'Backup not found.')
    if (!backup.sha256 || !/^[a-f0-9]{64}$/.test(backup.sha256) || !Number.isSafeInteger(backup.sizeBytes) || backup.sizeBytes < 0) {
      throw new Error('The backup is missing a valid SHA-256 digest or size.')
    }
    const directory = this.downloadDir()
    await mkdir(directory, { recursive: true })
    const filename = safeFilename(backup.filename, backupId)
    const temporary = join(directory, '.canto-' + randomUUID() + '.part')
    const hash = createHash('sha256')
    let received = 0
    let previousProgress = 0
    const publish = () => this.progress({ profileId: id, backupId, receivedBytes: received, totalBytes: backup.sizeBytes })
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, finish) {
        received += chunk.length
        if (received > backup.sizeBytes) return finish(new Error('The backup exceeded its announced size.'))
        hash.update(chunk)
        if (Date.now() - previousProgress > 200) { publish(); previousProgress = Date.now() }
        finish(null, chunk)
      },
    })
    try {
      publish()
      const generation = demo ? undefined : await this.generation(id)
      const source = generation ? await this.response(id, generation, 'GET', item('/v1/backups', backupId), undefined, 'download')
        : Readable.from([Buffer.from(required(this.demo.get(id).backupArchivesBase64[backupId]), 'base64')])
      await pipeline(source, meter, createWriteStream(temporary, { flags: 'wx', mode: 0o600 }))
      if (received !== backup.sizeBytes || hash.digest('hex') !== backup.sha256) throw new Error('The backup failed SHA-256 verification.')
      publish()
      if (generation) this.ssh.markOps(id, generation.endpoint, true)
      const path = await publishBackup(temporary, directory, filename)
      return { backupId, path }
    } finally { await rm(temporary, { force: true }) }
  }

  subscribe(id: string, sources: string[], consume: (entry: LogEntry) => void): Unsubscribe {
    const demo = this.isDemo(id, 'logs')
    if (!Array.isArray(sources) || !sources.length || !sources.every(isId)) throw new Error('Select valid log sources.')
    const wanted = new Set(sources)
    if (demo) {
      const sent = new Set<string>()
      const poll = () => {
        const host = this.demo.get(id)
        for (const entry of host.logs) if (wanted.has(entry.sourceId) && !sent.has(entry.id)) {
          sent.add(entry.id)
          consume(entry)
        }
      }
      const timer = setInterval(poll, 1000)
      queueMicrotask(() => { if (active) poll() })
      let active = true
      return () => { active = false; clearInterval(timer) }
    }
    const controller = new AbortController()
    void this.readLogs(id, [...wanted], controller.signal, consume)
    return () => controller.abort()
  }

  private async readLogs(id: string, sources: string[], signal: AbortSignal, consume: (entry: LogEntry) => void): Promise<void> {
    const path = query('/v1/logs', 'sources', sources)
    while (!signal.aborted) {
      try {
        const generation = await this.generation(id)
        const response = await this.response(id, generation, 'GET', path, undefined, 'logs', signal)
        if (!response.headers['content-type']?.startsWith('text/event-stream')) {
          response.destroy()
          throw new Error('Invalid log stream.')
        }
        this.ssh.markOps(id, generation.endpoint, true)
        const decoder = new StringDecoder('utf8')
        let buffer = ''
        let data = ''
        let event = ''
        for await (const chunk of response as AsyncIterable<Buffer>) {
          buffer += decoder.write(chunk)
          if (buffer.length + data.length > 1024 * 1024) throw new Error('Oversized log event.')
          let boundary: number
          while ((boundary = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, boundary).replace(/\r$/, '')
            buffer = buffer.slice(boundary + 1)
            if (line.startsWith('event:')) event = line.slice(6).trim()
            else if (line.startsWith('data:')) data += line.slice(5).replace(/^ /, '') + '\n'
            else if (!line) {
              if (event === 'log' && data && !signal.aborted) {
                const entry = parseLog(data)
                if (entry && sources.includes(entry.sourceId)) {
                  consume(redactPayload(entry, [generation.endpoint.token]) as LogEntry)
                }
              }
              event = ''
              data = ''
            }
          }
        }
      } catch (error) {
        if (error instanceof ApiResponseError && [400, 403, 404].includes(error.status)) return
      }
      try { await delay(2000, undefined, { signal }) } catch { return }
    }
  }
}

function parseLog(data: string): LogEntry | undefined {
  try {
    const entry: unknown = JSON.parse(data)
    if (isObject(entry) && isId(entry.id) && isId(entry.sourceId) && typeof entry.message === 'string'
      && typeof entry.timestamp === 'string' && ['debug', 'info', 'warn', 'error', 'unknown'].includes(String(entry.level))) {
      return entry as unknown as LogEntry
    }
  } catch { /* An invalid SSE event does not interrupt the subscription. */ }
  return undefined
}

function safeFilename(value: string, id: string): string {
  if (typeof value !== 'string' || /[\/\\\x00-\x1f<>:"|?*]|[. ]$/.test(value)
    || /^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i.test(value) || !value || value.length > 180) {
    return id + '.archive'
  }
  return value
}

async function publishBackup(temporary: string, directory: string, filename: string): Promise<string> {
  const extension = extname(filename)
  const stem = filename.slice(0, filename.length - extension.length)
  let useHardLink = true
  for (let suffix = 0; suffix < 1000; suffix++) {
    const destination = join(directory, suffix ? stem + '-' + suffix + extension : filename)
    try {
      if (useHardLink) {
        try { await link(temporary, destination); return destination }
        catch (error) {
          if (!['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
          useHardLink = false
        }
      }
      await copyFile(temporary, destination, constants.COPYFILE_EXCL)
      return destination
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('No unique backup filename could be allocated.')
}
