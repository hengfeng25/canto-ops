import { randomUUID } from 'node:crypto'
import type { DemoHostState } from '../shared/demoFixtures'
import type {
  ActionRequest, AgentConfig, BackupSummary, DocumentRecord, Job, MediaItem, MediaPatch, MediaUploadInput,
  Message, PatchAgentConfigResult, PreparedAction, SendMessageInput,
} from '../shared/types'
import type { ProfileStore } from './profileStore'
import type { InvokeApi } from './ipc'

type Api = Pick<InvokeApi, 'host' | 'documents' | 'memory' | 'model' | 'media' | 'messaging'>
const now = () => new Date().toISOString()
export function required<T>(value: T | null | undefined, message = 'The requested item was not found.'): T {
  if (value === undefined || value === null) throw new Error(message)
  return value
}
export function sameRevision(current: string, submitted: string): void {
  if (current !== submitted) throw new Error('revision_conflict: The item changed. Refresh it and retry.')
}

export class DemoOps implements Api {
  private readonly approvals = new WeakMap<DemoHostState, Map<string, PreparedAction>>()
  private readonly cooldowns = new WeakMap<DemoHostState, Map<string, number>>()

  constructor(private readonly profiles: ProfileStore) {}

  get(id: string): DemoHostState {
    const demo = this.profiles.demo
    if (!demo || !Object.hasOwn(demo.hosts, id)) throw new Error('Demo profile not found.')
    return demo.hosts[id as keyof typeof demo.hosts]
  }

  private allowed(host: DemoHostState, action: ActionRequest): void {
    if (action.kind === 'host.shutdown' || action.kind === 'backup.create') {
      if (!host.capabilities.modules[action.kind === 'host.shutdown' ? 'hostShutdown' : 'backups'].available) {
        throw new Error('The requested demo action is unavailable.')
      }
      return
    }
    const service = required(host.status.services.find(item => item.id === action.serviceId))
    const permissions = { 'service.start': service.allowStart, 'service.stop': service.allowStop, 'service.restart': service.allowRestart }
    if (!permissions[action.kind]) throw new Error('The requested demo action is disabled.')
    if ((this.cooldowns.get(host)?.get(service.id) ?? 0) > Date.now()) throw new Error('The service cooldown is active.')
  }

  prepare(id: string, action: ActionRequest): PreparedAction {
    const host = this.get(id)
    this.allowed(host, action)
    const jobId = randomUUID()
    const at = now()
    const prepared = {
      jobId, action, summary: action.kind + (action.serviceId ? ' ' + action.serviceId : ''),
      ackNonce: randomUUID(), expiresAt: new Date(Date.now() + 60000).toISOString(),
    }
    const approvals = this.approvals.get(host) ?? new Map<string, PreparedAction>()
    approvals.set(jobId, prepared)
    this.approvals.set(host, approvals)
    host.jobs[jobId] = { id: jobId, action, status: 'prepared', createdAt: at, updatedAt: at }
    return prepared
  }

  private job(id: string, jobId: string): Job {
    const host = this.get(id)
    const job = required(Object.hasOwn(host.jobs, jobId) ? host.jobs[jobId] : undefined)
    const approval = this.approvals.get(host)?.get(jobId)
    if (job.status !== 'prepared' || !approval || Date.parse(approval.expiresAt) > Date.now()) return job
    const at = now()
    const expired: Job = { ...job, status: 'expired', updatedAt: at, finishedAt: at,
      error: { code: 'approval_expired', message: 'The confirmation expired.' } }
    host.jobs[jobId] = expired
    return expired
  }

  private commit(id: string, jobId: string, nonce: string): Job {
    const host = this.get(id)
    const job = this.job(id, jobId)
    if (this.approvals.get(host)?.get(jobId)?.ackNonce !== nonce) throw new Error('Invalid action confirmation.')
    if (job.status === 'expired') throw new Error('The confirmation expired.')
    if (job.status !== 'prepared') return job
    this.allowed(host, job.action)
    const at = now()
    const result: Job = { ...job, status: 'succeeded', updatedAt: at, finishedAt: at }
    if (job.action.kind === 'backup.create') {
      const sample = required(host.backups[0])
      const filename = 'example-snapshot-' + jobId + '.tar.gz'
      const backup: BackupSummary = { ...sample, id: jobId, createdAt: at, filename }
      host.backupArchivesBase64[jobId] = host.backupArchivesBase64[sample.id]
      host.backups.unshift(backup)
      result.backupId = jobId
    } else if (job.action.kind === 'host.shutdown') {
      const action = job.action
      host.status.services.forEach(service => { service.state = 'stopped' })
      host.logs.push({ id: randomUUID(), sourceId: host.capabilities.logSources[0]?.id ?? 'demo',
        timestamp: at, level: 'info', message: 'Simulated ' + action.kind })
    } else {
      const service = required(host.status.services.find(item => item.id === job.action.serviceId))
      service.state = job.action.kind === 'service.stop' ? 'stopped' : 'running'
      const until = Date.now() + 5000
      const cooldown = this.cooldowns.get(host) ?? new Map<string, number>()
      cooldown.set(service.id, until)
      this.cooldowns.set(host, cooldown)
      service.cooldownUntil = new Date(until).toISOString()
      host.logs.push({ id: randomUUID(), sourceId: service.id, timestamp: at, level: 'info',
        message: 'Simulated ' + job.action.kind })
    }
    host.status.sampledAt = at
    host.jobs[jobId] = result
    return result
  }

  private saveDocument(id: string, docId: string, revision: string, content: string): DocumentRecord {
    const doc = required(this.get(id).documents.find(item => item.id === docId))
    if (!doc.writable) throw new Error('The document is read-only.')
    sameRevision(doc.revision, revision)
    Object.assign(doc, { content, revision: randomUUID(), updatedAt: now() })
    return doc
  }

  private upload(id: string, meta: MediaUploadInput): MediaItem {
    const host = this.get(id)
    const bytes = Buffer.from(meta.contentBase64, 'base64')
    const item: MediaItem = {
      id: randomUUID(), revision: randomUUID(), updatedAt: now(), title: meta.title, description: meta.description,
      kind: meta.kind, mimeType: meta.mimeType, sizeBytes: bytes.length,
    }
    host.media.push(item)
    if (/^image\/(?:png|jpeg|webp|svg\+xml)$/.test(item.mimeType)) {
      host.thumbnails[item.id] = { itemId: item.id, revision: item.revision,
        dataUrl: 'data:' + item.mimeType + ';base64,' + bytes.toString('base64') }
    }
    return item
  }

  private updateMedia(id: string, itemId: string, patch: MediaPatch): MediaItem {
    const host = this.get(id)
    const item = required(host.media.find(record => record.id === itemId))
    sameRevision(item.revision, patch.revision)
    if (patch.title !== undefined) item.title = patch.title
    if (patch.description) item.description = patch.description
    else if (patch.description === '') delete item.description
    item.revision = randomUUID()
    item.updatedAt = now()
    const thumbnail = host.thumbnails[itemId]
    if (thumbnail) thumbnail.revision = item.revision
    return item
  }

  private send(id: string, input: SendMessageInput): Message {
    const conversation = required(this.get(id).conversations.find(item => item.id === input.conversationId))
    if (!input.text) throw new Error('A message must contain text.')
    const message: Message = { id: randomUUID(), conversationId: input.conversationId, direction: 'outgoing', text: input.text, sentAt: now() }
    conversation.messages.push(message)
    conversation.updatedAt = message.sentAt
    return message
  }

  host: Api['host'] = {
    getHealth: async id => this.get(id).health,
    getCapabilities: async id => this.get(id).capabilities,
    getStatus: async id => this.get(id).status,
    prepareAction: async (id, action) => this.prepare(id, action),
    commitAction: async (id, jobId, nonce) => this.commit(id, jobId, nonce),
    getJob: async (id, jobId) => this.job(id, jobId),
  }

  documents: Api['documents'] = {
    list: async id => this.get(id).documents.map(({ content, ...summary }) => summary),
    get: async (id, docId) => required(this.get(id).documents.find(item => item.id === docId)),
    save: async (id, docId, revision, content) => this.saveDocument(id, docId, revision, content),
  }

  memory: Api['memory'] = {
    tree: async (id, parent) => {
      const memory = this.get(id).memory
      return parent === undefined ? memory.root : required(Object.hasOwn(memory.children, parent) ? memory.children[parent] : undefined)
    },
    read: async (id, file) => {
      const { files } = this.get(id).memory
      return required(Object.hasOwn(files, file) ? files[file] : undefined)
    },
    history: async (id, limit = 50) => this.get(id).memory.history.slice(0, limit),
    diff: async (id, hash) => {
      const { diffs } = this.get(id).memory
      return required(Object.hasOwn(diffs, hash) ? diffs[hash] : undefined)
    },
  }

  model: Api['model'] = {
    get: async id => required(this.get(id).model, 'Demo model settings are unavailable.'),
    switchPreset: async (id, revision, presetId) => {
      const model = await this.model.get(id)
      sameRevision(model.revision, revision)
      required(model.presets.find(preset => preset.id === presetId))
      model.activePresetId = presetId
      model.revision = randomUUID()
      return model
    },
    getAgentConfig: async id => required(this.get(id).agentConfig, 'Demo agent settings are unavailable.'),
    patchAgentConfig: async (id, revision, changes, serviceId) => {
      const host = this.get(id)
      const current = required(host.agentConfig)
      sameRevision(current.revision, revision)
      const config: AgentConfig = { ...current, settings: { ...current.settings, ...changes }, revision: randomUUID() }
      const result: PatchAgentConfigResult = { config }
      if (serviceId) result.restartAction = this.prepare(id, { kind: 'service.restart', serviceId })
      host.agentConfig = config
      return result
    },
  }

  media: Api['media'] = {
    list: async id => this.get(id).media,
    thumbnail: async (id, itemId, revision) => {
      const host = this.get(id)
      const item = required(host.media.find(media => media.id === itemId))
      sameRevision(item.revision, revision)
      return required(host.thumbnails[itemId])
    },
    upload: async (id, meta) => this.upload(id, meta),
    update: async (id, itemId, patch) => this.updateMedia(id, itemId, patch),
    remove: async (id, itemId) => {
      const host = this.get(id)
      host.media = host.media.filter(item => item.id !== itemId)
      delete host.thumbnails[itemId]
    },
  }

  messaging: Api['messaging'] = {
    conversations: async id => [...this.get(id).conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    send: async (id, input) => this.send(id, input),
  }
}
