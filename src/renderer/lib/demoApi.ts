import { createDemoState, type DemoHostState, type DemoProfileId, type DemoState } from '@shared/demoFixtures';
import type {
  ActionRequest,
  BackupProgress,
  CantoApi,
  ConnectionState,
  GlobalSettings,
  HostProfile,
  Id,
  Job,
  LogEntry,
  PreparedAction,
  ProfileCreateInput,
  ProfilePatch,
  ServiceState,
} from '@shared/types';

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function createBrowserDemoApi(): CantoApi {
  let demo: DemoState = createDemoState();
  let profiles: HostProfile[] = [];
  let activeId: Id | null = null;
  let settings: GlobalSettings = { ...demo.settings };
  const connListeners = new Set<(state: ConnectionState) => void>();
  const progressListeners = new Set<(progress: BackupProgress) => void>();
  const preparedMap = new Map<Id, { profileId: Id; prepared: PreparedAction }>();

  function getHost(profileId: Id): DemoHostState {
    const key = (profileId in demo.hosts ? profileId : 'demo-agent-studio') as DemoProfileId;
    return demo.hosts[key];
  }

  function emitConn(state: ConnectionState) {
    for (const cb of connListeners) cb(clone(state));
  }

  return {
    profiles: {
      async list() {
        return clone(profiles);
      },
      async get(id) {
        return clone(profiles.find((p) => p.id === id) ?? null);
      },
      async create(input: ProfileCreateInput) {
        const created: HostProfile = {
          schemaVersion: 1,
          id: uid('host'),
          ...clone(input),
        };
        profiles.push(created);
        activeId = created.id;
        return clone(created);
      },
      async update(id: Id, patch: ProfilePatch) {
        const idx = profiles.findIndex((p) => p.id === id);
        if (idx < 0) throw new Error('Profile not found');
        profiles[idx] = { ...profiles[idx], ...clone(patch) };
        return clone(profiles[idx]);
      },
      async remove(id: Id) {
        profiles = profiles.filter((p) => p.id !== id);
        if (activeId === id) activeId = profiles[0]?.id ?? null;
      },
      async setActive(id: Id) {
        activeId = id;
      },
      async getActiveId() {
        return activeId;
      },
      async exportSanitized(id: Id) {
        const p = profiles.find((x) => x.id === id);
        if (!p) throw new Error('Profile not found');
        const safe = clone(p);
        safe.routes = safe.routes.map((r) =>
          r.mode === 'explicit' && r.auth.kind === 'keyFile'
            ? { ...r, auth: { kind: 'keyFile', keyPath: '~/.ssh/id_ed25519' } }
            : r,
        );
        if (safe.ops.tokenSource === 'stored-token') {
          safe.ops = { ...safe.ops, storedTokenRef: 'REDACTED_TOKEN_REF' };
        }
        return JSON.stringify(safe, null, 2);
      },
      async importJson(raw: string) {
        const parsed = JSON.parse(raw) as HostProfile;
        if (parsed.schemaVersion !== 1 || !parsed.name) {
          throw new Error('Invalid HostProfile JSON (requires schemaVersion: 1 and name)');
        }
        const imported: HostProfile = {
          ...parsed,
          id: uid('imported'),
          isDemo: false,
        };
        profiles.push(imported);
        activeId = imported.id;
        return clone(imported);
      },
      async enterDemoMode() {
        demo = createDemoState();
        const existingNonDemo = profiles.filter((p) => !p.isDemo);
        profiles = [...clone(demo.profiles), ...existingNonDemo];
        activeId = demo.activeProfileId;
        return clone(demo.profiles.find((p) => p.id === demo.activeProfileId)!);
      },
      async resetDemo() {
        demo = createDemoState();
        const existingNonDemo = profiles.filter((p) => !p.isDemo);
        profiles = [...clone(demo.profiles), ...existingNonDemo];
        activeId = demo.activeProfileId;
        return clone(demo.profiles.find((p) => p.id === demo.activeProfileId)!);
      },
    },
    wizard: {
      async testSshRoute(route) {
        await new Promise((r) => setTimeout(r, 420));
        if (route.mode === 'explicit' && !route.host.trim()) {
          return {
            ok: false,
            error: { id: 'ssh-host', label: 'SSH Host', status: 'failed', message: 'Host address is empty.' },
          };
        }
        return {
          ok: true,
          route: {
            routeId: route.id,
            path: route.kind === 'tailscale' ? 'derp' : 'direct',
            latencyMs: route.kind === 'tailscale' ? 68 : 14,
          },
        };
      },
      async testOpsDaemon(_route, ops) {
        await new Promise((r) => setTimeout(r, 450));
        if (!ops.enabled) {
          return {
            ok: false,
            error: { id: 'ops-disabled', label: 'Ops Daemon', status: 'skipped', message: 'Daemon is disabled (panel-only mode).' },
          };
        }
        const host = demo.hosts['demo-agent-studio'];
        return { ok: true, health: clone(host.health), capabilities: clone(host.capabilities) };
      },
      async generateInstallSnippet(preset, options) {
        const port = options.port ?? 18090;
        return [
          `# 1. Copy the host/ directory from canto-ops to your Linux host (or clone the repo)`,
          `git clone https://github.com/hengfeng25/canto-ops.git && cd canto-ops`,
          `# 2. Run the least-privilege installer with the "${preset}" preset`,
          `sudo bash host/install.sh --preset ${preset} --port ${port}`,
          `# 3. Verify loopback health on the host`,
          `curl -s http://127.0.0.1:${port}/v1/health`,
        ].join('\n');
      },
    },
    connection: {
      async get(profileId) {
        return clone(getHost(profileId).connection);
      },
      async diagnose(profileId) {
        const h = getHost(profileId);
        return {
          state: clone(h.connection),
          checks: [
            { id: 'route', label: 'SSH Route Resolution', status: 'passed', message: `Resolved via ${h.connection.route?.path ?? 'direct'} (${h.connection.route?.latencyMs ?? 20}ms)` },
            { id: 'tunnel', label: 'Ephemeral Loopback Forward', status: 'passed', message: 'Bound dynamically on 127.0.0.1 (49152-65535)' },
            {
              id: 'daemon',
              label: 'Host Ops Daemon (/v1/health)',
              status: h.health.status === 'ok' ? 'passed' : 'warning',
              message: `Daemon ${h.health.daemonVersion} reports status=${h.health.status}`,
            },
            { id: 'caps', label: 'Capability Negotiation', status: 'passed', message: `${h.capabilities.logSources.length} log source(s) advertised` },
          ],
        };
      },
      async reconnect(profileId) {
        const h = getHost(profileId);
        h.connection = { ...h.connection, updatedAt: new Date().toISOString() };
        emitConn(h.connection);
        return clone(h.connection);
      },
      async disconnect(profileId) {
        const h = getHost(profileId);
        h.connection = { ...h.connection, phase: 'disconnected', ssh: 'disconnected', ops: 'disconnected', updatedAt: new Date().toISOString() };
        emitConn(h.connection);
        return clone(h.connection);
      },
      onChange(cb) {
        connListeners.add(cb);
        return () => connListeners.delete(cb);
      },
    },
    host: {
      async getHealth(profileId) {
        return clone(getHost(profileId).health);
      },
      async getCapabilities(profileId) {
        return clone(getHost(profileId).capabilities);
      },
      async getStatus(profileId) {
        return clone(getHost(profileId).status);
      },
      async prepareAction(profileId: Id, req: ActionRequest) {
        const jobId = uid('job');
        const prepared: PreparedAction = {
          jobId,
          action: clone(req),
          summary:
            req.kind === 'host.shutdown'
              ? 'Gracefully stop managed workloads and power off the remote host.'
              : req.kind === 'backup.create'
              ? 'Create a compressed SHA-256 verified backup archive on the host.'
              : `Execute ${req.kind} on service "${req.serviceId}".`,
          ackNonce: uid('nonce'),
          expiresAt: new Date(Date.now() + 90_000).toISOString(),
        };
        preparedMap.set(jobId, { profileId, prepared });
        return clone(prepared);
      },
      async commitAction(profileId: Id, jobId: Id, ackNonce: string) {
        const rec = preparedMap.get(jobId);
        if (!rec || rec.prepared.ackNonce !== ackNonce) {
          throw new Error('Invalid or expired approval nonce.');
        }
        preparedMap.delete(jobId);
        const h = getHost(profileId);
        const now = new Date().toISOString();
        const act = rec.prepared.action;
        let backupId: Id | undefined;

        if (act.kind === 'service.start' || act.kind === 'service.restart') {
          const svc = h.status.services.find((s) => s.id === act.serviceId);
          if (svc) {
            svc.state = 'running' as ServiceState;
            svc.message = `Updated via ${act.kind} at ${now}`;
          }
        } else if (act.kind === 'service.stop') {
          const svc = h.status.services.find((s) => s.id === act.serviceId);
          if (svc) {
            svc.state = 'stopped' as ServiceState;
            svc.message = `Stopped cleanly at ${now}`;
          }
        } else if (act.kind === 'backup.create') {
          backupId = uid('bak');
          h.backups.unshift({
            id: backupId,
            filename: `${h.status.hostname}-${now.slice(0, 10)}.tar.gz`,
            createdAt: now,
            sizeBytes: 2480128,
            sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
          });
        }

        const job: Job = {
          id: jobId,
          action: act,
          status: 'succeeded',
          createdAt: now,
          updatedAt: now,
          finishedAt: now,
          ...(backupId ? { backupId } : {}),
        };
        h.jobs[jobId] = job;
        return clone(job);
      },
      async getJob(profileId: Id, jobId: Id) {
        const job = getHost(profileId).jobs[jobId];
        if (!job) throw new Error('Job not found');
        return clone(job);
      },
    },
    documents: {
      async list(profileId) {
        return clone(getHost(profileId).documents.map(({ content: _c, ...meta }) => meta));
      },
      async get(profileId, docId) {
        const doc = getHost(profileId).documents.find((d) => d.id === docId);
        if (!doc) throw new Error('Document not found');
        return clone(doc);
      },
      async save(profileId, docId, _revision, content) {
        const doc = getHost(profileId).documents.find((d) => d.id === docId);
        if (!doc) throw new Error('Document not found');
        doc.content = content;
        doc.revision = uid('rev');
        doc.updatedAt = new Date().toISOString();
        return clone(doc);
      },
    },
    memory: {
      async tree(profileId, parentId) {
        const mem = getHost(profileId).memory;
        return clone(parentId ? mem.children[parentId] ?? [] : mem.root);
      },
      async read(profileId, fileId) {
        const file = getHost(profileId).memory.files[fileId];
        if (!file) throw new Error('Memory file not found');
        return clone(file);
      },
      async history(profileId, limit) {
        const list = getHost(profileId).memory.history;
        return clone(limit ? list.slice(0, limit) : list);
      },
      async diff(profileId, commitHash) {
        const d = getHost(profileId).memory.diffs[commitHash];
        if (!d) throw new Error('Diff not found');
        return clone(d);
      },
    },
    model: {
      async get(profileId) {
        const m = getHost(profileId).model;
        if (!m) throw new Error('Model module unavailable on this host');
        return clone(m);
      },
      async switchPreset(profileId, _revision, presetId) {
        const m = getHost(profileId).model;
        if (!m) throw new Error('Model module unavailable');
        m.activePresetId = presetId;
        m.revision = uid('mrev');
        return clone(m);
      },
      async getAgentConfig(profileId) {
        const c = getHost(profileId).agentConfig;
        if (!c) throw new Error('Agent config unavailable');
        return clone(c);
      },
      async patchAgentConfig(profileId, _revision, changes, restartServiceId) {
        const c = getHost(profileId).agentConfig;
        if (!c) throw new Error('Agent config unavailable');
        c.settings = { ...c.settings, ...clone(changes) };
        c.revision = uid('crev');
        let restartAction: PreparedAction | undefined;
        if (restartServiceId) {
          restartAction = {
            jobId: uid('job'),
            action: { kind: 'service.restart', serviceId: restartServiceId },
            summary: `Restart service "${restartServiceId}" to apply updated config.`,
            ackNonce: uid('nonce'),
            expiresAt: new Date(Date.now() + 90_000).toISOString(),
          };
          preparedMap.set(restartAction.jobId, { profileId, prepared: restartAction });
        }
        return { config: clone(c), ...(restartAction ? { restartAction } : {}) };
      },
    },
    media: {
      async list(profileId) {
        return clone(getHost(profileId).media);
      },
      async thumbnail(profileId, itemId, revision) {
        const thumb = getHost(profileId).thumbnails[itemId];
        if (thumb) return clone(thumb);
        return {
          itemId,
          revision,
          dataUrl:
            'data:image/svg+xml;utf8,' +
            encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" rx="24" fill="#172034"/><circle cx="80" cy="80" r="32" fill="#E2A458"/></svg>`,
            ),
        };
      },
      async upload(profileId, meta) {
        const h = getHost(profileId);
        const item = {
          id: uid('media'),
          title: meta.title,
          description: meta.description,
          kind: meta.kind,
          mimeType: meta.mimeType,
          sizeBytes: Math.round((meta.contentBase64.length * 3) / 4),
          revision: uid('medrev'),
          updatedAt: new Date().toISOString(),
        };
        h.media.unshift(item);
        h.thumbnails[item.id] = {
          itemId: item.id,
          revision: item.revision,
          dataUrl: `data:${meta.mimeType};base64,${meta.contentBase64}`,
        };
        return clone(item);
      },
      async update(profileId, itemId, patch) {
        const item = getHost(profileId).media.find((m) => m.id === itemId);
        if (!item) throw new Error('Media item not found');
        if (patch.title !== undefined) item.title = patch.title;
        if (patch.description !== undefined) item.description = patch.description || undefined;
        item.revision = uid('medrev');
        item.updatedAt = new Date().toISOString();
        return clone(item);
      },
      async remove(profileId, itemId) {
        const h = getHost(profileId);
        h.media = h.media.filter((m) => m.id !== itemId);
      },
    },
    messaging: {
      async conversations(profileId) {
        return clone(getHost(profileId).conversations);
      },
      async send(profileId, input) {
        const conv = getHost(profileId).conversations.find((c) => c.id === input.conversationId);
        if (!conv) throw new Error('Conversation not found');
        const msg = {
          id: uid('msg'),
          conversationId: input.conversationId,
          direction: 'outgoing' as const,
          text: input.text,
          sentAt: new Date().toISOString(),
        };
        conv.messages.push(msg);
        conv.updatedAt = msg.sentAt;
        return clone(msg);
      },
    },
    backups: {
      async list(profileId) {
        return clone(getHost(profileId).backups);
      },
      async create(profileId) {
        const jobId = uid('job');
        const prepared: PreparedAction = {
          jobId,
          action: { kind: 'backup.create' },
          summary: 'Create a compressed SHA-256 verified backup snapshot on the remote host.',
          ackNonce: uid('nonce'),
          expiresAt: new Date(Date.now() + 90_000).toISOString(),
        };
        preparedMap.set(jobId, { profileId, prepared });
        return clone(prepared);
      },
      async download(profileId, backupId) {
        for (const pct of [25, 65, 100]) {
          await new Promise((r) => setTimeout(r, 120));
          for (const cb of progressListeners) {
            cb({ profileId, backupId, receivedBytes: pct * 20480, totalBytes: 2048000 });
          }
        }
        return { backupId, path: `~/Downloads/${backupId}.tar.gz` };
      },
      async openFolder() {
        return;
      },
      onProgress(cb) {
        progressListeners.add(cb);
        return () => progressListeners.delete(cb);
      },
    },
    logs: {
      subscribe(profileId, sources, cb) {
        const h = getHost(profileId);
        const filtered = h.logs.filter((l) => sources.length === 0 || sources.includes(l.sourceId));
        filtered.forEach((entry) => setTimeout(() => cb(clone(entry)), 20));
        const timer = setInterval(() => {
          const src = sources[0] ?? h.capabilities.logSources[0]?.id ?? 'system';
          const synthetic: LogEntry = {
            id: uid('log'),
            sourceId: src,
            timestamp: new Date().toISOString(),
            level: 'info',
            message: `[demo-stream] Heartbeat OK on ${h.status.hostname} (${src})`,
          };
          cb(synthetic);
        }, 5500);
        return () => clearInterval(timer);
      },
    },
    panels: {
      async list(profileId) {
        const p = profiles.find((x) => x.id === profileId);
        return clone(p?.panels ?? []);
      },
      async show() {},
      async hide() {},
      async reload() {},
      async openExternal() {},
    },
    diagnostics: {
      async exportRedacted(profileId) {
        const h = getHost(profileId);
        return JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            profileId,
            connection: h.connection,
            health: h.health,
            capabilities: h.capabilities,
            secretsRedacted: true,
          },
          null,
          2,
        );
      },
    },
    settings: {
      async get() {
        return clone(settings);
      },
      async update(patch) {
        settings = { ...settings, ...patch };
        return clone(settings);
      },
    },
    window: {
      async minimize() {},
      async toggleMaximize() {
        return false;
      },
      async close() {},
      async isMaximized() {
        return false;
      },
      onMaximizeChange() {
        return () => {};
      },
    },
  };
}
