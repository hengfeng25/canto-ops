/** Shared by the daemon client, Electron preload, and browser preview. */
export type Id = string
export type Revision = string
export type Timestamp = string
export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject
export type JsonObject = { [key: string]: JsonValue }
export type Unsubscribe = () => void

// Desktop host profile (host-profile.schema.json).

export type InstallPreset = 'minimal-vps' | 'docker-systemd' | 'resident-os'
export type HostPreset = InstallPreset | 'panel-only' | 'custom'

export type SshAuth =
  | { kind: 'keyFile'; keyPath: string; passphraseNote?: string }
  | { kind: 'agent'; keyPath?: never; passphraseNote?: never }
  | { kind: 'sshConfig'; keyPath?: never; passphraseNote?: never }

export type SshRouteKind = 'tailscale' | 'lan' | 'direct'

interface SshRouteBase {
  id: Id
  label: string
  kind: SshRouteKind
  bindSourceIp?: string
  autoBindTailscale?: boolean
  expectedHostKeyFingerprint?: string
}

export type SshRoute = SshRouteBase & (
  | {
      mode: 'explicit'
      host: string
      /** Defaults to 22. */
      port?: number
      username: string
      sshConfigAlias?: never
      auth: Exclude<SshAuth, { kind: 'sshConfig' }>
    }
  | {
      mode: 'sshConfig'
      sshConfigAlias: string
      host?: never
      port?: never
      username?: never
      auth: Extract<SshAuth, { kind: 'sshConfig' }>
    }
)

interface OpsConfigBase {
  /** Defaults to 127.0.0.1. */
  remoteHost?: string
  /** Defaults to 18090. */
  remotePort?: number
  expectedHostId?: Id
}

export type OpsConfig = OpsConfigBase & (
  | { enabled: boolean; tokenSource: 'session-bootstrap'; bootstrapCommand?: string; storedTokenRef?: never }
  | { enabled: true; tokenSource: 'stored-token'; storedTokenRef: string; bootstrapCommand?: never }
  | { enabled: false; tokenSource: 'stored-token'; storedTokenRef?: string; bootstrapCommand?: never }
)

export interface ProfileModules {
  services: boolean
  documents: boolean
  memory: boolean
  model: boolean
  media: boolean
  messaging: boolean
  logs: boolean
  backups: boolean
  panels: boolean
  shortcuts?: boolean
}

interface RemotePanelBase {
  id: Id
  name: string
  description?: string
  path: string
  approvedOrigin?: string
  embeddable: boolean
  authHint?: string
}

export type RemotePanel = RemotePanelBase & (
  | { kind: 'ssh-forward'; remoteHost: string; remotePort: number; directUrl?: never }
  | { kind: 'https-direct'; directUrl: string; remoteHost?: never; remotePort?: never }
)

export type GuardrailTarget = 'documents' | 'messaging' | 'actions'
export type GuardrailScope = GuardrailTarget | 'all'

interface GuardrailRuleBase {
  id: Id
  name: string
  enabled: boolean
  scope: GuardrailScope
  message: string
}

export type GuardrailRule = GuardrailRuleBase & (
  | { kind: 'forbidden-substring' | 'regex-block'; pattern: string; caseSensitive?: boolean; maxLength?: never }
  | { kind: 'max-length'; maxLength: number; pattern?: never; caseSensitive?: never }
  | { kind: 'require-approval'; pattern: string; caseSensitive?: boolean; maxLength?: never }
  | { kind: 'require-approval'; pattern?: never; caseSensitive?: never; maxLength?: never }
)

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6

export interface Reminder {
  id: Id
  label: string
  enabled: boolean
  timeHHMM: string
  timezone: string
  daysOfWeek: DayOfWeek[]
  message: string
}

export interface HostProfile {
  schemaVersion: 1
  id: Id
  name: string
  description?: string
  preset: HostPreset
  accentColor: string
  avatarLabel: string
  isDemo?: boolean
  routes: SshRoute[]
  ops: OpsConfig
  modules: ProfileModules
  panels: RemotePanel[]
  guardrails: GuardrailRule[]
  reminders: Reminder[]
}

// Linux daemon configuration (host-config.schema.json).

export type ServiceProvider = 'systemd' | 'docker' | 'command'

interface ServiceConfigBase {
  id: Id
  name: string
  cooldownSeconds?: number
}

interface ServicePermissions {
  allowStart: boolean
  allowStop: boolean
  allowRestart: boolean
}

type CommandPermission<Permission extends keyof ServicePermissions, Command extends string> =
  | (Record<Permission, true> & Record<Command, string>)
  | (Record<Permission, false> & Partial<Record<Command, string>>)

type ManagedServiceTarget =
  | { provider: 'systemd'; unit: string; container?: never }
  | { provider: 'docker'; container: string; unit?: never }

type ServiceCommand = 'statusCommand' | 'startCommand' | 'stopCommand' | 'restartCommand'

export type ServiceConfig = ServiceConfigBase & (
  | (ManagedServiceTarget & ServicePermissions & Partial<Record<ServiceCommand, never>>)
  | ({
      provider: 'command'
      statusCommand: string
      unit?: never
      container?: never
    } & CommandPermission<'allowStart', 'startCommand'>
      & CommandPermission<'allowStop', 'stopCommand'>
      & CommandPermission<'allowRestart', 'restartCommand'>)
)

export type DocumentFormat = 'markdown' | 'yaml' | 'json' | 'text'

export interface DocumentConfig {
  id: Id
  title: string
  path: string
  format: DocumentFormat
  writable: boolean
}

type EnabledSection<T> = ({ enabled: true } & T) | ({ enabled: false } & Partial<T>)

export type MemoryConfig = EnabledSection<{ rootDir: string; gitRepoDir?: string }>
export type ModelConfig = EnabledSection<{ configPath: string; providerPresets: ProviderPreset[] }>
export type MediaManifestFormat = 'canto' | 'list'
export type MediaConfig = EnabledSection<{ dir: string; indexFile?: string; manifestFormat?: MediaManifestFormat; mountPrefix?: string }>
export type BackupsConfig = EnabledSection<{ dir: string; createCommand?: string }>

export type MessagingAdapter = 'none' | 'onebot-ws' | 'webhook' | 'command'

export type MessagingConfig = (
  | { enabled: false; adapter: 'none'; endpoint?: never; command?: never }
  | (EnabledSection<{ endpoint: string }> & { adapter: 'onebot-ws'; tokenFile?: string; command?: never })
  | (EnabledSection<{ endpoint: string }> & { adapter: 'webhook'; command?: never })
  | (EnabledSection<{ command: string }> & { adapter: 'command'; endpoint?: never })
) & {
  allowCustomTarget?: boolean
  supportsMedia?: boolean
  supportsReply?: boolean
  supportsMention?: boolean
  supportsProactive?: boolean
}

export type LogProvider = 'systemd' | 'docker' | 'file'

export interface LogSourceConfig {
  id: Id
  label: string
  provider: LogProvider
  target: string
}

export interface ActionsConfig {
  allowHostShutdown: boolean
  shutdownCommand?: string
}

/** Omitted sections use the selected preset. Explicit sections replace the preset section. */
export interface HostConfig {
  preset: InstallPreset
  services?: ServiceConfig[]
  documents?: DocumentConfig[]
  memory?: MemoryConfig
  model?: ModelConfig
  media?: MediaConfig
  messaging?: MessagingConfig
  backups?: BackupsConfig
  logs?: LogSourceConfig[]
  actions?: ActionsConfig
  shortcuts?: ShortcutConfig[]
}

// Daemon API payloads (openapi.yaml). IDs and revisions are opaque to consumers.

export type ApiErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'capability_unavailable'
  | 'revision_conflict'
  | 'idempotency_conflict'
  | 'cooldown_active'
  | 'approval_expired'
  | 'invalid_approval'
  | 'unsupported_media_type'
  | 'payload_too_large'
  | 'internal_error'

export interface ApiError {
  code: ApiErrorCode
  message: string
  details?: JsonObject
}

export interface Health {
  apiVersion: 'v1'
  daemonVersion: string
  hostId: Id
  status: 'ok' | 'degraded'
}

export type CapabilityReasonCode = 'disabled' | 'not_configured' | 'unsupported' | 'temporarily_unavailable'

export type CapabilityAvailability =
  | { available: true; reasonCode?: never; message?: never }
  | { available: false; reasonCode: CapabilityReasonCode; message?: string }

export type CapabilityKey =
  | 'status' | 'services' | 'documents' | 'memory' | 'model' | 'agentConfig'
  | 'media' | 'messaging' | 'logs' | 'backups' | 'hostShutdown'

export interface LogSource {
  id: Id
  label: string
  provider: LogProvider
}

export interface Capabilities {
  modules: Record<CapabilityKey, CapabilityAvailability>
  logSources: LogSource[]
}

export interface ResourceUsage {
  cpuPercent: number
  memoryUsedBytes: number
  memoryTotalBytes: number
  diskUsedBytes: number
  diskTotalBytes: number
}

export type ServiceState = 'running' | 'stopped' | 'restarting' | 'degraded' | 'failed' | 'unknown'

export interface ServiceStatus extends ServicePermissions {
  id: Id
  name: string
  provider: ServiceProvider
  state: ServiceState
  message?: string
  cooldownUntil?: Timestamp
}

export interface HostStatus {
  hostId: Id
  hostname: string
  sampledAt: Timestamp
  uptimeSeconds: number
  resources: ResourceUsage
  services: ServiceStatus[]
}

export type ActionRequest =
  | { kind: 'service.start' | 'service.stop' | 'service.restart'; serviceId: Id }
  | { kind: 'host.shutdown' | 'backup.create'; serviceId?: never }

export interface PreparedAction {
  jobId: Id
  action: ActionRequest
  summary: string
  ackNonce: string
  expiresAt: Timestamp
}

export interface CommitActionInput {
  ackNonce: string
}

interface JobBase {
  id: Id
  action: ActionRequest
  createdAt: Timestamp
  updatedAt: Timestamp
}

export type Job = JobBase & (
  | { status: 'prepared' | 'queued' | 'running'; finishedAt?: never; backupId?: never; error?: never }
  | { status: 'succeeded'; finishedAt: Timestamp; backupId?: Id; error?: never }
  | { status: 'failed' | 'expired'; finishedAt: Timestamp; error: ApiError; backupId?: never }
)

export interface DocumentSummary {
  id: Id
  title: string
  format: DocumentFormat
  writable: boolean
  revision: Revision
  updatedAt: Timestamp
}

export interface DocumentRecord extends DocumentSummary {
  content: string
}

export interface DocumentSaveInput {
  revision: Revision
  content: string
}

export interface MemoryEntry {
  id: Id
  name: string
  path: string
  kind: 'directory' | 'file'
}

export interface MemoryFile {
  id: Id
  name: string
  path: string
  revision: Revision
  content: string
}

export interface MemoryCommit {
  hash: string
  summary: string
  committedAt: Timestamp
}

export interface MemoryDiff {
  commitHash: string
  patch: string
}

export interface ModelPreset {
  id: Id
  name: string
  provider: string
  model: string
  baseUrl?: string
}

export interface ProviderPreset extends ModelPreset {
  credentialRef?: string
}

export interface ModelState {
  revision: Revision
  activePresetId: Id | null
  presets: ModelPreset[]
}

export interface SwitchModelPresetInput {
  revision: Revision
  presetId: Id
}

export interface AgentConfig {
  revision: Revision
  name: string
  settings: JsonObject
}

export interface PatchAgentConfigInput {
  revision: Revision
  changes: JsonObject
  restartServiceId?: Id
}

export interface PatchAgentConfigResult {
  config: AgentConfig
  restartAction?: PreparedAction
}

export type MediaKind = 'image' | 'audio' | 'video'

export interface MediaItem {
  id: Id
  title: string
  description?: string
  kind: MediaKind
  mimeType: string
  sizeBytes: number
  revision: Revision
  updatedAt: Timestamp
}

export interface MediaThumbnail {
  itemId: Id
  revision: Revision
  /** Use as an image source. */
  dataUrl: string
}

export interface MediaUploadInput {
  title: string
  description?: string
  kind: MediaKind
  mimeType: string
  contentBase64: string
}

export interface MediaPatch {
  revision: Revision
  title?: string
  /** An empty string clears the description. */
  description?: string
}

export interface Message {
  id: Id
  conversationId: Id
  direction: 'incoming' | 'outgoing'
  text: string
  sentAt: Timestamp
  kind?: 'text' | 'media'
  mediaId?: Id
  receipt?: string
  remoteMessageId?: string
}

export interface Conversation {
  id: Id
  label: string
  kind: 'direct' | 'group'
  updatedAt: Timestamp
  messages: Message[]
}

export interface SendMessageInput {
  conversationId?: Id
  target?: { kind: 'direct' | 'group'; id: string }
  kind?: 'text' | 'media'
  text?: string
  mediaId?: Id
  mediaRevision?: Revision
  replyTo?: string
  mentionId?: string
  proactive?: boolean
  idempotencyKey?: string
}

export interface HostExtensions {
  apiVersion: 'v1'
  messaging: {
    allowCustomTarget: boolean
    supportsMedia: boolean
    supportedMediaKinds: MediaKind[]
    supportsReply: boolean
    supportsMention: boolean
    supportsProactive: boolean
    supportsReceipts: boolean
  }
  media: { writable: boolean; manifestFormat: MediaManifestFormat }
  shortcuts: { available: boolean; count: number }
}

export interface ShortcutParamDef {
  id: Id
  label: string
  type: 'string' | 'boolean'
  required?: boolean
}

export type ShortcutParams = Record<string, string | boolean>

export interface ShortcutSpec {
  id: Id
  name: string
  description?: string
  category?: string
  icon?: string
  requiresApproval: boolean
  cooldownSeconds: number
  params?: ShortcutParamDef[]
  cooldownUntil?: Timestamp
}

export interface ShortcutConfig extends Omit<ShortcutSpec, 'cooldownUntil' | 'cooldownSeconds'> {
  command: string | string[]
  timeoutSeconds?: number
  cooldownSeconds?: number
}

export interface ShortcutPrepareInput { params?: ShortcutParams }
export interface ShortcutRunInput extends ShortcutPrepareInput { runId?: Id; ackNonce?: string }

export interface ShortcutPrepared {
  shortcutId: Id
  runId: Id
  ackNonce: string
  expiresAt: Timestamp
}

export interface ShortcutOutput { format: 'text' | 'markdown' | 'json'; value: string }

interface ShortcutRunBase {
  id: Id
  shortcutId: Id
  createdAt: Timestamp
  updatedAt: Timestamp
}

export type ShortcutRun = ShortcutRunBase & (
  | { status: 'queued' | 'running'; finishedAt?: never; output?: never; error?: never }
  | { status: 'succeeded'; finishedAt: Timestamp; output: ShortcutOutput; error?: never }
  | { status: 'failed'; finishedAt: Timestamp; error: ApiError; output?: never }
)

export interface BackupSummary {
  id: Id
  filename: string
  createdAt: Timestamp
  sizeBytes: number
  sha256?: string
}

/** Raw application/octet-stream response from the daemon. */
export type BackupArchive = ArrayBuffer

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'unknown'

/** JSON payload of a log event on the SSE stream. */
export interface LogEntry {
  id: Id
  sourceId: Id
  timestamp: Timestamp
  level: LogLevel
  message: string
}

// Desktop and browser bridge (window.canto).

export interface GlobalSettings {
  language: 'zh-CN' | 'en'
  theme: 'dark' | 'light'
  autoStart: boolean
  closeToTray: boolean
  notifyServiceDown: boolean
  notifyReminders: boolean
  notifyHighResource: boolean
  /** Empty uses the platform download directory. */
  backupDownloadDir: string
  soundEffects?: boolean
}

export type ProfileCreateInput = Omit<HostProfile, 'schemaVersion' | 'id' | 'isDemo'>
export type ProfilePatch = Partial<ProfileCreateInput>

export type ConnectionPhase = 'disconnected' | 'connecting' | 'connected' | 'degraded' | 'error'

export interface RouteTelemetry {
  routeId: Id
  path: 'direct' | 'derp' | 'unknown'
  latencyMs?: number
}

export interface ConnectionState {
  profileId: Id
  phase: ConnectionPhase
  ssh: ConnectionPhase
  ops: ConnectionPhase
  updatedAt: Timestamp
  route?: RouteTelemetry
  message?: string
}

export interface DiagnosticCheck {
  id: Id
  label: string
  status: 'passed' | 'warning' | 'failed' | 'skipped'
  message: string
}

export interface ConnectionDiagnosis {
  state: ConnectionState
  checks: DiagnosticCheck[]
}

export type SshRouteTest = { ok: true; route: RouteTelemetry } | { ok: false; error: DiagnosticCheck }
export type OpsDaemonTest =
  | { ok: true; health: Health; capabilities: Capabilities }
  | { ok: false; error: DiagnosticCheck }

export interface InstallOptions {
  port?: number
}

export interface BackupDownloadResult {
  backupId: Id
  path: string
}

export interface BackupProgress {
  profileId: Id
  backupId: Id
  receivedBytes: number
  totalBytes?: number
}

export interface PanelBounds {
  x: number
  y: number
  width: number
  height: number
}

export type PanelState = 'idle' | 'opening' | 'ready' | 'suspended' | 'blocked' | 'error'

export interface PanelStatus {
  profileId: Id
  panelId: Id
  attemptId: string
  state: PanelState
  url?: string
  message?: string
  blockedUrl?: string
}

export interface CantoApi {
  profiles: {
    list(): Promise<HostProfile[]>
    get(id: Id): Promise<HostProfile | null>
    create(input: ProfileCreateInput): Promise<HostProfile>
    update(id: Id, patch: ProfilePatch): Promise<HostProfile>
    remove(id: Id): Promise<void>
    setActive(id: Id): Promise<void>
    getActiveId(): Promise<Id | null>
    /** Importable profile JSON with credential references, key paths, and passphrase hints removed. */
    exportSanitized(id: Id): Promise<string>
    importJson(raw: string): Promise<HostProfile>
    enterDemoMode(): Promise<HostProfile>
    resetDemo(): Promise<HostProfile>
  }
  wizard: {
    testSshRoute(route: SshRoute): Promise<SshRouteTest>
    testOpsDaemon(route: SshRoute, ops: OpsConfig): Promise<OpsDaemonTest>
    generateInstallSnippet(preset: InstallPreset, options: InstallOptions): Promise<string>
  }
  connection: {
    get(profileId: Id): Promise<ConnectionState>
    diagnose(profileId: Id): Promise<ConnectionDiagnosis>
    reconnect(profileId: Id): Promise<ConnectionState>
    disconnect(profileId: Id): Promise<ConnectionState>
    onChange(cb: (state: ConnectionState) => void): Unsubscribe
  }
  host: {
    getHealth(profileId: Id): Promise<Health>
    getCapabilities(profileId: Id): Promise<Capabilities>
    getExtensions(profileId: Id): Promise<HostExtensions>
    getStatus(profileId: Id): Promise<HostStatus>
    prepareAction(profileId: Id, req: ActionRequest): Promise<PreparedAction>
    commitAction(profileId: Id, jobId: Id, ackNonce: string): Promise<Job>
    getJob(profileId: Id, jobId: Id): Promise<Job>
  }
  documents: {
    list(profileId: Id): Promise<DocumentSummary[]>
    get(profileId: Id, docId: Id): Promise<DocumentRecord>
    save(profileId: Id, docId: Id, revision: Revision, content: string): Promise<DocumentRecord>
  }
  memory: {
    tree(profileId: Id, parentId?: Id): Promise<MemoryEntry[]>
    read(profileId: Id, fileId: Id): Promise<MemoryFile>
    history(profileId: Id, limit?: number): Promise<MemoryCommit[]>
    diff(profileId: Id, commitHash: string): Promise<MemoryDiff>
  }
  model: {
    get(profileId: Id): Promise<ModelState>
    switchPreset(profileId: Id, revision: Revision, presetId: Id): Promise<ModelState>
    getAgentConfig(profileId: Id): Promise<AgentConfig>
    patchAgentConfig(
      profileId: Id, revision: Revision, changes: JsonObject, restartServiceId?: Id
    ): Promise<PatchAgentConfigResult>
  }
  media: {
    list(profileId: Id): Promise<MediaItem[]>
    thumbnail(profileId: Id, itemId: Id, revision: Revision): Promise<MediaThumbnail>
    upload(profileId: Id, meta: MediaUploadInput): Promise<MediaItem>
    update(profileId: Id, itemId: Id, patch: MediaPatch): Promise<MediaItem>
    remove(profileId: Id, itemId: Id): Promise<void>
  }
  messaging: {
    conversations(profileId: Id): Promise<Conversation[]>
    send(profileId: Id, input: SendMessageInput): Promise<Message>
  }
  shortcuts: {
    list(profileId: Id): Promise<ShortcutSpec[]>
    prepare(profileId: Id, shortcutId: Id, input?: ShortcutPrepareInput): Promise<ShortcutPrepared>
    run(profileId: Id, shortcutId: Id, input?: ShortcutRunInput): Promise<ShortcutRun>
    getRun(profileId: Id, runId: Id): Promise<ShortcutRun>
  }
  backups: {
    list(profileId: Id): Promise<BackupSummary[]>
    create(profileId: Id): Promise<PreparedAction>
    download(profileId: Id, backupId: Id): Promise<BackupDownloadResult>
    openFolder(): Promise<void>
    onProgress(cb: (progress: BackupProgress) => void): Unsubscribe
  }
  logs: {
    subscribe(profileId: Id, sources: Id[], cb: (entry: LogEntry) => void): Unsubscribe
  }
  panels: {
    list(profileId: Id): Promise<RemotePanel[]>
    show(profileId: Id, panelId: Id, bounds: PanelBounds): Promise<void>
    hide(): Promise<void>
    reload(profileId: Id, panelId: Id): Promise<void>
    openExternal(profileId: Id, panelId: Id): Promise<void>
    closeExternal(profileId: Id, panelId: Id): Promise<void>
    suspend(suspended: boolean): Promise<void>
    onStatus(cb: (status: PanelStatus) => void): Unsubscribe
    onCommandShortcut(cb: () => void): Unsubscribe
  }
  diagnostics: {
    exportRedacted(profileId: Id): Promise<string>
  }
  settings: {
    get(): Promise<GlobalSettings>
    update(patch: Partial<GlobalSettings>): Promise<GlobalSettings>
  }
  window: {
    minimize(): Promise<void>
    toggleMaximize(): Promise<boolean>
    close(): Promise<void>
    isMaximized(): Promise<boolean>
    onMaximizeChange(cb: (maximized: boolean) => void): Unsubscribe
  }
}

declare global {
  interface Window {
    canto: CantoApi
  }
}
