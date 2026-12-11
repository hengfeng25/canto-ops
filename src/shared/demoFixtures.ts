import type {
  AgentConfig,
  BackupSummary,
  Capabilities,
  CapabilityAvailability,
  ConnectionState,
  Conversation,
  DocumentRecord,
  GlobalSettings,
  Health,
  HostProfile,
  HostStatus,
  Id,
  Job,
  LogEntry,
  LogSource,
  MediaItem,
  MediaThumbnail,
  MemoryCommit,
  MemoryDiff,
  MemoryEntry,
  MemoryFile,
  ModelState,
  ProfileModules,
  ServiceStatus,
  ShortcutSpec,
  SshRoute,
} from './types'

export type DemoProfileId = 'demo-minimal-vps' | 'demo-agent-studio' | 'demo-edge-degraded'
export type DemoProfile = HostProfile & { id: DemoProfileId; isDemo: true }

export interface DemoHostState {
  connection: ConnectionState
  health: Health
  capabilities: Capabilities
  status: HostStatus
  jobs: Partial<Record<Id, Job>>
  documents: DocumentRecord[]
  memory: {
    root: MemoryEntry[]
    children: Partial<Record<Id, MemoryEntry[]>>
    files: Partial<Record<Id, MemoryFile>>
    history: MemoryCommit[]
    diffs: Partial<Record<string, MemoryDiff>>
  }
  model: ModelState | null
  agentConfig: AgentConfig | null
  media: MediaItem[]
  thumbnails: Partial<Record<Id, MediaThumbnail>>
  conversations: Conversation[]
  shortcuts: ShortcutSpec[]
  backups: BackupSummary[]
  backupArchivesBase64: Partial<Record<Id, string>>
  logs: LogEntry[]
}

export interface DemoState {
  activeProfileId: DemoProfileId
  profiles: DemoProfile[]
  hosts: Record<DemoProfileId, DemoHostState>
  settings: GlobalSettings
}

const SAMPLE_AT = '2026-01-15T12:00:00Z'
const EARLIER = '2026-01-15T11:45:00Z'
const MIB = 1024 * 1024

// A gzip-compressed tar containing only a synthetic README.txt.
const DEMO_ARCHIVE =
  'H4sIAAAAAAAC/+3NsQrCMBSF4cw+xX2CUDToLG1HF98ghkCLmEhzK/r2hi6Cuzr4f8u5nDPcY7/vDr3Vu5qPaaqtc0tW71nHzete+p1zayON+YK5qJ/qS/OfWp80SxcvWU4+nOer+CkM4y1aaXPSmLTUJkp5JB2ijsGuDAAAAAAAAAAAAAAAAADg954cL4C1ACgAAA=='

function buildProfile(
  id: DemoProfileId,
  details: Pick<HostProfile, 'name' | 'description' | 'preset' | 'accentColor' | 'avatarLabel'>,
  routes: SshRoute[],
  modules: Partial<ProfileModules> = {},
): DemoProfile {
  return {
    schemaVersion: 1,
    id,
    ...details,
    isDemo: true,
    routes,
    ops: {
      enabled: true, remoteHost: '127.0.0.1', remotePort: 18090, tokenSource: 'session-bootstrap', expectedHostId: id,
    },
    modules: {
      services: true,
      documents: false,
      memory: false,
      model: false,
      media: false,
      messaging: false,
      logs: true,
      backups: true,
      panels: false,
      ...modules,
    },
    panels: [],
    guardrails: [],
    reminders: [],
  }
}

function explicitRoute(kind: SshRoute['kind'], label: string, host: string): SshRoute {
  return {
    id: kind, label, kind, mode: 'explicit', host, port: 22, username: 'opsuser', auth: { kind: 'agent' },
  }
}

function availability(enabled: boolean): CapabilityAvailability {
  return enabled ? { available: true } : { available: false, reasonCode: 'disabled' }
}

function buildHost(
  profile: DemoProfile,
  hostname: string,
  services: ServiceStatus[],
  logSources: LogSource[],
  latencyMs: number,
  resources: HostStatus['resources'],
): DemoHostState {
  const backupId = profile.id + '-snapshot'
  const hostId = profile.id
  return {
    connection: {
      profileId: hostId,
      phase: 'connected',
      ssh: 'connected',
      ops: 'connected',
      updatedAt: SAMPLE_AT,
      route: { routeId: profile.routes[0].id, path: 'direct', latencyMs },
    },
    health: { apiVersion: 'v1', daemonVersion: '1.0.0', hostId, status: 'ok' },
    capabilities: {
      modules: {
        status: availability(true),
        services: availability(profile.modules.services),
        documents: availability(profile.modules.documents),
        memory: availability(profile.modules.memory),
        model: availability(profile.modules.model),
        agentConfig: availability(profile.modules.model),
        media: availability(profile.modules.media),
        messaging: availability(profile.modules.messaging),
        logs: availability(profile.modules.logs),
        backups: availability(profile.modules.backups),
        hostShutdown: availability(profile.preset === 'resident-os'),
      },
      logSources,
    },
    status: { hostId, hostname, sampledAt: SAMPLE_AT, uptimeSeconds: 86400, resources, services },
    jobs: {},
    documents: [],
    memory: { root: [], children: {}, files: {}, history: [], diffs: {} },
    model: null,
    agentConfig: null,
    media: [],
    thumbnails: {},
    conversations: [],
    shortcuts: [],
    backups: [{
      id: backupId,
      filename: hostname + '-demo.tar.gz',
      createdAt: EARLIER,
      sizeBytes: 148,
      sha256: 'f8ca4b5c0f820bb5119b0c362a4a2d93ac2883fb87b5c8a16a1f41f31f973816',
    }],
    backupArchivesBase64: { [backupId]: DEMO_ARCHIVE },
    logs: [],
  }
}

function service(id: Id, name: string, provider: ServiceStatus['provider']): ServiceStatus {
  return {
    id, name, provider, state: 'running', allowStart: true, allowStop: true, allowRestart: true,
  }
}

function createMinimal() {
  const profile = buildProfile('demo-minimal-vps', {
    name: 'Minimal Linux VPS',
    description: 'A small Linux host with systemd services, live logs, and backups.',
    preset: 'minimal-vps', accentColor: '#4C9DFF', avatarLabel: 'VPS',
  }, [explicitRoute('direct', 'Direct SSH', '192.0.2.10')])

  const host = buildHost(profile, 'example-vps', [
    service('example-web', 'Example Web', 'systemd'),
    service('example-timer', 'Example Timer', 'systemd'),
  ], [
    { id: 'example-web', label: 'Example Web journal', provider: 'systemd' },
    { id: 'example-timer', label: 'Example Timer journal', provider: 'systemd' },
  ], 32, {
    cpuPercent: 12, memoryUsedBytes: 640 * MIB, memoryTotalBytes: 2048 * MIB,
    diskUsedBytes: 3072 * MIB, diskTotalBytes: 20480 * MIB,
  })
  host.shortcuts = [{
    id: 'sample-host-summary', name: 'Sample host summary', description: 'Show synthetic uptime and service status.',
    category: 'Diagnostics', icon: 'activity', requiresApproval: false, cooldownSeconds: 3,
  }]
  host.logs = [
    { id: 'log-vps-1', sourceId: 'example-web', timestamp: EARLIER, level: 'info', message: 'Example web service is ready.' },
    { id: 'log-vps-2', sourceId: 'example-timer', timestamp: SAMPLE_AT, level: 'info', message: 'Scheduled example task completed.' },
  ]
  return { profile, host }
}

function setStudioMemory(host: DemoHostState): void {
  const hash = '9a4b5e047d1ac6f289a69d832b4c11ffa238d271'
  const previousHash = '3ca7401ef2b85a99023ad6621c4f539a869b207d'
  const note = {
    id: 'memory-observations',
    name: 'observations.md',
    path: 'journal/observations.md',
  }
  host.memory = {
    root: [{ id: 'memory-journal', name: 'journal', path: 'journal', kind: 'directory' }],
    children: { 'memory-journal': [{ ...note, kind: 'file' }] },
    files: {
      [note.id]: {
        ...note, revision: 'memory-2',
        content: '# Observations\n\nThe example queue cleared after the scheduled sweep.\n',
      },
    },
    history: [
      { hash, summary: 'Record the scheduled sweep', committedAt: SAMPLE_AT },
      { hash: previousHash, summary: 'Start the observations journal', committedAt: EARLIER },
    ],
    diffs: {
      [hash]: {
        commitHash: hash,
        patch: [
          'diff --git a/journal/observations.md b/journal/observations.md',
          '--- a/journal/observations.md',
          '+++ b/journal/observations.md',
          '@@ -1 +1,3 @@',
          ' # Observations',
          '+',
          '+The example queue cleared after the scheduled sweep.',
          '',
        ].join('\n'),
      },
      [previousHash]: {
        commitHash: previousHash,
        patch: [
          'diff --git a/journal/observations.md b/journal/observations.md',
          'new file mode 100644',
          '--- /dev/null',
          '+++ b/journal/observations.md',
          '@@ -0,0 +1 @@',
          '+# Observations',
          '',
        ].join('\n'),
      },
    },
  }
}

function studioDocument(id: Id, title: string, content: string): DocumentRecord {
  return { id, title, format: 'markdown', writable: true, revision: id + '-1', updatedAt: SAMPLE_AT, content }
}

function setStudioMedia(host: DemoHostState): void {
  const cards = [
    { id: 'sample-landscape', title: 'Sample Landscape', colors: ['#18354B', '#6CCBB2'], shape: '<path d="M0 170L112 64l69 58 50-34 89 82z"/>' },
    { id: 'sample-orbits', title: 'Sample Orbits', colors: ['#302453', '#A88AFF'], shape: '<circle cx="160" cy="90" r="56"/><circle cx="243" cy="62" r="10"/>' },
    { id: 'sample-grid', title: 'Sample Grid', colors: ['#433424', '#ECAE6C'], shape: '<rect x="52" y="43" width="130" height="94" rx="8"/><rect x="200" y="69" width="66" height="68" rx="8"/>' },
  ]
  for (const { id, title, colors: [background, foreground], shape } of cards) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">'
      + '<rect width="320" height="180" fill="' + background + '"/>'
      + '<g fill="' + foreground + '">' + shape + '</g></svg>'
    const revision = id + '-1'
    host.media.push({
      id, title, description: 'Synthetic artwork generated from geometric shapes.',
      kind: 'image', mimeType: 'image/svg+xml', sizeBytes: svg.length, revision, updatedAt: SAMPLE_AT,
    })
    host.thumbnails[id] = { itemId: id, revision, dataUrl: 'data:image/svg+xml,' + encodeURIComponent(svg) }
  }
}

function createStudio() {
  const profile = buildProfile('demo-agent-studio', {
    name: 'Resident Agent Studio',
    description: 'Atlas manages a synthetic workspace with documents, models, media, and conversations.',
    preset: 'resident-os', accentColor: '#916BEB', avatarLabel: 'AS',
  }, [
    explicitRoute('tailscale', 'Tailscale SSH', '100.64.0.10'),
    explicitRoute('lan', 'LAN SSH', '198.51.100.20'),
  ], { documents: true, memory: true, model: true, media: true, messaging: true, panels: true })
  profile.panels = [
    {
      id: 'studio-console', name: 'Studio Console', kind: 'ssh-forward',
      remoteHost: 'studio.example.internal', remotePort: 8080, path: '/overview', embeddable: true,
    },
    {
      id: 'studio-handbook', name: 'Studio Handbook', kind: 'https-direct',
      directUrl: 'https://ops.example.internal', approvedOrigin: 'https://ops.example.internal',
      path: '/handbook', embeddable: false,
    },
  ]
  profile.guardrails = [
    {
      id: 'sample-text-block', name: 'Sample marker', enabled: true, scope: 'documents',
      kind: 'forbidden-substring', pattern: 'DEMO-BLOCK', message: 'Remove the demo block marker.',
    },
    {
      id: 'sample-message-limit', name: 'Message length', enabled: true, scope: 'messaging',
      kind: 'max-length', maxLength: 500, message: 'Shorten the sample message to 500 characters.',
    },
    {
      id: 'sample-shutdown-review', name: 'Review shutdown', enabled: true, scope: 'actions',
      kind: 'require-approval', pattern: 'shutdown', message: 'Confirm the requested shutdown.',
    },
  ]
  profile.reminders = [{
    id: 'studio-review', label: 'Review sample notes', enabled: true,
    timeHHMM: '09:00', timezone: 'UTC', daysOfWeek: [1, 2, 3, 4, 5],
    message: 'Review the example workspace notes.',
  }]

  const host = buildHost(profile, 'example-studio', [
    service('example-worker', 'Atlas Worker', 'systemd'),
    service('example-index', 'Media Index', 'docker'),
  ], [
    { id: 'example-worker', label: 'Worker journal', provider: 'systemd' },
    { id: 'example-index', label: 'Media index logs', provider: 'docker' },
  ], 48, {
    cpuPercent: 24, memoryUsedBytes: 6144 * MIB, memoryTotalBytes: 16384 * MIB,
    diskUsedBytes: 24576 * MIB, diskTotalBytes: 102400 * MIB,
  })
  host.shortcuts = [{
    id: 'sample-workspace-report', name: 'Sample workspace report', description: 'Create a simulated workspace report.',
    category: 'Workspace', icon: 'clipboard-list', requiresApproval: true, cooldownSeconds: 5,
    params: [{ id: 'label', label: 'Report label', type: 'string', required: true },
      { id: 'include-media', label: 'Include media count', type: 'boolean' }],
  }]
  host.documents = [
    studioDocument('persona', 'persona.md', '# Atlas\n\nAtlas organizes the sample workspace and records handoff notes.\n'),
    studioDocument('guidelines', 'guidelines.md', '# Guidelines\n\nKeep summaries short. Ask for approval before changing service state.\n'),
    studioDocument('notes', 'notes.md', '# Notes\n\nThe demo media index was refreshed during the morning sweep.\n'),
  ]
  setStudioMemory(host)
  host.model = {
    revision: 'model-1',
    activePresetId: 'example-openai',
    presets: [
      { id: 'example-openai', name: 'OpenAI', provider: 'openai', model: 'example-chat', baseUrl: 'https://openai.example.internal/v1' },
      { id: 'example-deepseek', name: 'DeepSeek', provider: 'deepseek', model: 'example-reasoning', baseUrl: 'https://deepseek.example.internal/v1' },
      { id: 'example-ollama', name: 'Ollama', provider: 'ollama', model: 'example-local', baseUrl: 'http://ollama.example.internal:11434' },
    ],
  }
  host.agentConfig = {
    revision: 'agent-1', name: 'Atlas',
    settings: { verbosity: 'concise', maxSteps: 8, workspaceMode: 'review', tags: ['sample', 'studio'] },
  }
  setStudioMedia(host)
  host.conversations = [
    {
      id: 'studio-desk', label: 'Studio Desk', kind: 'group', updatedAt: SAMPLE_AT,
      messages: [
        { id: 'desk-message-1', conversationId: 'studio-desk', direction: 'incoming', text: 'Is the example media index ready?', sentAt: EARLIER },
        { id: 'desk-message-2', conversationId: 'studio-desk', direction: 'outgoing', text: 'The sample cards are ready for review.', sentAt: SAMPLE_AT },
      ],
    },
    {
      id: 'studio-inbox', label: 'Sample Inbox', kind: 'direct', updatedAt: EARLIER,
      messages: [
        { id: 'inbox-message-1', conversationId: 'studio-inbox', direction: 'incoming', text: 'Please review the sample notes.', sentAt: EARLIER },
      ],
    },
  ]
  host.logs = [
    { id: 'log-studio-1', sourceId: 'example-worker', timestamp: EARLIER, level: 'info', message: 'Atlas loaded the example workspace.' },
    { id: 'log-studio-2', sourceId: 'example-index', timestamp: SAMPLE_AT, level: 'info', message: 'Indexed three synthetic media items.' },
  ]
  return { profile, host }
}

function createEdge() {
  const profile = buildProfile('demo-edge-degraded', {
    name: 'Edge Docker Node',
    description: 'A Docker node using a Tailscale relay while one workload recovers.',
    preset: 'docker-systemd', accentColor: '#EB8B53', avatarLabel: 'ED',
  }, [
    explicitRoute('tailscale', 'Tailscale SSH', '100.64.0.30'),
    explicitRoute('direct', 'Fallback SSH', '203.0.113.30'),
  ], { messaging: true })
  const host = buildHost(profile, 'example-edge', [
    service('example-gateway', 'Example Gateway', 'docker'),
    {
      ...service('example-worker', 'Example Worker', 'docker'),
      state: 'restarting', message: 'Waiting for the container health check.',
    },
  ], [
    { id: 'example-gateway', label: 'Gateway container', provider: 'docker' },
    { id: 'example-worker', label: 'Worker container', provider: 'docker' },
  ], 285, {
    cpuPercent: 71, memoryUsedBytes: 7552 * MIB, memoryTotalBytes: 8192 * MIB,
    diskUsedBytes: 28672 * MIB, diskTotalBytes: 40960 * MIB,
  })
  host.connection.phase = 'degraded'
  host.connection.ops = 'degraded'
  host.connection.message = 'Tailscale is using a DERP relay.'
  host.connection.route = { routeId: 'tailscale', path: 'derp', latencyMs: 285 }
  host.health.status = 'degraded'
  host.capabilities.modules.messaging = {
    available: false, reasonCode: 'temporarily_unavailable', message: 'The example adapter is reconnecting.',
  }
  host.jobs['edge-restart'] = {
    id: 'edge-restart', status: 'running', action: { kind: 'service.restart', serviceId: 'example-worker' },
    createdAt: EARLIER, updatedAt: SAMPLE_AT,
  }
  host.logs = [
    { id: 'log-edge-1', sourceId: 'example-gateway', timestamp: EARLIER, level: 'info', message: 'Gateway accepted the synthetic health probe.' },
    { id: 'log-edge-2', sourceId: 'example-worker', timestamp: SAMPLE_AT, level: 'warn', message: 'Worker container is restarting under memory pressure.' },
  ]
  return { profile, host }
}

/** Creates an independent, deterministic snapshot for preview, Electron, and demo resets. */
export function createDemoState(): DemoState {
  const minimal = createMinimal()
  const studio = createStudio()
  const edge = createEdge()
  return {
    activeProfileId: 'demo-minimal-vps',
    profiles: [minimal.profile, studio.profile, edge.profile],
    hosts: {
      'demo-minimal-vps': minimal.host,
      'demo-agent-studio': studio.host,
      'demo-edge-degraded': edge.host,
    },
    settings: {
      language: 'en', theme: 'dark', autoStart: false, closeToTray: true,
      notifyServiceDown: true, notifyReminders: true, notifyHighResource: true, backupDownloadDir: '',
    },
  }
}
