import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import Module, { createRequire } from 'node:module'
import { Readable } from 'node:stream'
import test from 'node:test'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const originalLoad = Module._load
const originalTs = require.extensions['.ts']
const partitions = new Map()
const views = []
const externalUrls = []
let loadPage
let setProxy

function deferred() {
  let resolve, reject
  const promise = new Promise((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}

class Contents extends EventEmitter {
  url = ''
  destroyed = false
  setWindowOpenHandler() {}
  loadURL(url) {
    this.url = url
    return loadPage(this, url)
  }
  getURL() { return this.url }
  isDestroyed() { return this.destroyed }
  close() { this.destroyed = true; this.emit('destroyed') }
  reload() {}
}

class View {
  webContents = new Contents()
  constructor() { views.push(this) }
  setBounds(bounds) { this.bounds = bounds }
}

function partition() {
  const instance = new EventEmitter()
  instance.setPermissionRequestHandler = () => {}
  instance.setPermissionCheckHandler = () => {}
  instance.setProxy = options => setProxy(options)
  instance.webRequest = { onBeforeRequest: listener => { instance.request = listener } }
  return instance
}

const electron = {
  WebContentsView: View,
  session: { fromPartition: key => {
    if (!partitions.has(key)) partitions.set(key, partition())
    return partitions.get(key)
  } },
  shell: { openExternal: async url => { externalUrls.push(url) } },
}

let openTransport
let requestHttp
class MockConnectionFailure extends Error {
  constructor(check) { super(check.message); this.check = check }
}
const transportMock = {
  openTransport: (...args) => openTransport(...args),
  check: (id, label, status, message) => ({ id, label, status, message }),
  failure: (id, label, message) => new MockConnectionFailure({ id, label, status: 'failed', message }),
  tailscalePath: async () => 'unknown',
  ConnectionFailure: MockConnectionFailure,
}

let PanelManager, SshManager, OpsClient
try {
  require.extensions['.ts'] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        resolveJsonModule: true,
      },
    })
    module._compile(outputText, filename)
  }
  Module._load = function (id, ...args) {
    if (id === 'electron') return electron
    if (id === './sshTransport') return transportMock
    if (id === 'node:http') return { Agent: class { destroy() {} }, request: (...args) => requestHttp(...args) }
    return originalLoad.call(this, id, ...args)
  }
  ;({ PanelManager } = require('../src/electron/panelManager.ts'))
  ;({ SshManager } = require('../src/electron/sshManager.ts'))
  ;({ OpsClient } = require('../src/electron/opsClient.ts'))
} finally {
  Module._load = originalLoad
  if (originalTs) require.extensions['.ts'] = originalTs
  else delete require.extensions['.ts']
}

const panel = { id: 'example-panel', kind: 'ssh-forward', remoteHost: 'example.invalid', remotePort: 8000,
  embeddable: true, path: '/example' }
const profile = { id: 'example-host', routes: [{ id: 'example-route' }], ops: { enabled: false },
  panels: [panel, { ...panel, id: 'external-example-panel' }], modules: { panels: true } }
const profiles = { require: () => profile }
const startingBounds = { x: 0, y: 0, width: 50, height: 50 }
const latestBounds = { x: 25, y: 30, width: 300, height: 250 }
const flush = () => new Promise(resolve => setImmediate(resolve))

function panelHarness() {
  views.length = 0
  partitions.clear()
  externalUrls.length = 0
  setProxy = async () => {}
  loadPage = async () => {}
  const changes = []
  const forwards = []
  const attached = new Set()
  const window = {
    visible: true, minimized: false, isDestroyed: () => false, isVisible: () => window.visible,
    isMinimized: () => window.minimized, getContentSize: () => [800, 600],
    contentView: { addChildView: view => { assert(!attached.has(view)); attached.add(view) },
      removeChildView: view => { assert(attached.delete(view)) } },
  }
  let shortcuts = 0
  const ssh = { panelPort: (profileId, key, host, port, signal) => {
    const pending = deferred()
    forwards.push({ profileId, key, host, port, signal, ...pending })
    return pending.promise
  } }
  const panels = new PanelManager(profiles, ssh, () => window, event => changes.push(event), () => { shortcuts++ })
  return { panels, changes, attached, forwards, window, shortcuts: () => shortcuts }
}

function grant(forward, port) {
  const lease = { port, signal: forward.signal, release() {} }
  forward.resolve(lease)
}

test('panel show deduplicates startup, waits for direct proxy, and uses the newest bounds', async () => {
  const { panels, changes, attached, forwards } = panelHarness()
  const proxy = deferred()
  const proxySettings = []
  const started = deferred()
  const load = deferred()
  setProxy = options => { proxySettings.push(options); return proxy.promise }
  loadPage = () => { started.resolve(); return load.promise }
  const first = panels.show(profile.id, panel.id, startingBounds)
  const second = panels.show(profile.id, panel.id, latestBounds)
  assert.equal(forwards.length, 1)
  assert.equal(forwards[0].key, 'embed:example-panel')
  assert.deepEqual(changes.map(event => event.state), ['opening'])
  grant(forwards[0], 43001)
  await flush()
  assert.deepEqual(proxySettings, [{ mode: 'direct' }])
  assert.equal(views.length, 0)
  proxy.resolve()
  await started.promise
  assert.equal(attached.size, 0)
  load.resolve()
  await Promise.all([first, second])
  assert.deepEqual(views[0].bounds, latestBounds)
  assert.deepEqual([...attached], views)
  assert.deepEqual(changes.map(event => event.state), ['opening', 'ready'])
  assert.equal(changes[1].attemptId, changes[0].attemptId)
  panels.hide()
  assert(forwards[0].signal.aborted)
  assert(views[0].webContents.isDestroyed())
  assert.equal(changes.at(-1).state, 'idle')
})

test('panel suspension and window visibility retain the page and SSH lease', async () => {
  const { panels, changes, attached, forwards, window } = panelHarness()
  const opened = panels.show(profile.id, panel.id, startingBounds)
  panels.suspend(true)
  grant(forwards[0], 43001)
  await opened
  assert.equal(attached.size, 0)
  assert.equal(changes.at(-1).state, 'suspended')
  await panels.show(profile.id, panel.id, latestBounds)
  panels.suspend(false)
  assert.equal(attached.size, 1)
  assert.deepEqual(views[0].bounds, latestBounds)
  assert.equal(changes.at(-1).state, 'ready')
  window.minimized = true
  panels.suspendWindow(true)
  assert.equal(attached.size, 0)
  assert(!forwards[0].signal.aborted)
  assert(!views[0].webContents.isDestroyed())
  window.minimized = false
  panels.suspendWindow(false)
  assert.deepEqual([...attached], views)
  window.visible = false
  panels.suspendWindow(true)
  panels.hide()
  window.visible = true
  panels.suspendWindow(false)
  assert.equal(attached.size, 0)
})

test('panel policy allows local resources and reports blocked top-level navigation', async () => {
  const { panels, changes, forwards, shortcuts } = panelHarness()
  const opened = panels.show(profile.id, panel.id, startingBounds)
  grant(forwards[0], 43001)
  await opened
  const session = [...partitions.values()][0]
  const decision = (url, resourceType) => {
    let allowed
    session.request({ url, resourceType }, result => { allowed = !result.cancel })
    return allowed
  }
  for (const url of ['about:blank', 'data:image/png,example', 'blob:http://127.0.0.1:43001/example',
    'http://localhost:43001/example', 'ws://localhost:43001/socket']) assert(decision(url, 'subFrame'), url)
  for (const url of ['blob:https://example.invalid/id', 'http://localhost:43002/example',
    'https://localhost:43001/example', 'ws://127.0.0.2:43001/socket']) assert(!decision(url, 'script'), url)
  assert(!decision('data:text/html,example', 'mainFrame'))
  assert.equal(changes.at(-1).blockedUrl, 'data:text/html,example')
  const contents = views[0].webContents
  let blocked = false
  const event = { url: 'https://example.invalid/', isMainFrame: true, preventDefault: () => { blocked = true } }
  contents.emit('will-redirect', event)
  assert(blocked)
  assert.equal(changes.at(-1).state, 'blocked')
  assert.equal(changes.at(-1).blockedUrl, event.url)
  let prevented = 0
  for (const modifier of ['control', 'meta']) {
    contents.emit('before-input-event', { preventDefault: () => { prevented++ } },
      { key: 'K', type: 'keyDown', [modifier]: true })
  }
  assert.equal(prevented, 2)
  assert.equal(shortcuts(), 2)
  panels.hide()
})

test('same-origin replacement navigation keeps the view after ERR_ABORTED', async () => {
  const { panels, changes, forwards, attached } = panelHarness()
  const started = deferred()
  const load = deferred()
  loadPage = contents => { started.resolve(contents); return load.promise }
  const opened = panels.show(profile.id, panel.id, startingBounds)
  grant(forwards[0], 43001)
  const contents = await started.promise
  load.reject(Object.assign(new Error('aborted'), { errno: -3, code: 'ERR_ABORTED' }))
  await opened
  contents.url = 'http://localhost:43001/redirected'
  contents.emit('did-finish-load')
  assert(!contents.isDestroyed())
  assert.equal(attached.size, 1)
  assert.equal(changes.at(-1).url, contents.url)
  assert.equal(changes.at(-1).state, 'ready')
  panels.hide()
})

test('external forwards use a separate namespace and can be independently closed', async () => {
  const { panels, forwards } = panelHarness()
  const embedded = panels.show(profile.id, 'external-example-panel', startingBounds)
  const external = panels.openExternal(profile.id, panel.id)
  assert.deepEqual(forwards.map(forward => forward.key), ['embed:external-example-panel', 'ext:example-panel'])
  grant(forwards[0], 43001)
  grant(forwards[1], 43002)
  await Promise.all([embedded, external])
  assert.deepEqual(externalUrls, ['http://127.0.0.1:43002/example'])
  panels.closeExternal(profile.id, panel.id)
  assert(forwards[1].signal.aborted)
  assert(!forwards[0].signal.aborted)
  const pending = panels.openExternal(profile.id, panel.id)
  panels.closeProfile(profile.id)
  grant(forwards[2], 43003)
  await pending
  assert.equal(externalUrls.length, 1)
  assert(forwards[0].signal.aborted)
  assert(forwards[2].signal.aborted)
})

test('Ops messaging uses rich queries, a 45-second send timeout and safe legacy defaults', async () => {
  const wire = []
  requestHttp = (options, receive) => {
    const capture = { options }
    wire.push(capture)
    const request = new EventEmitter()
    request.setTimeout = duration => { capture.timeout = duration }
    request.end = body => {
      capture.body = body === undefined ? undefined : JSON.parse(body)
      const responses = {
        '/v1/extensions': [404, { code: 'not_found' }],
        '/v1/messaging/conversations?view=rich': [200, []],
        '/v1/messaging/send?view=rich': [201, { id: 'sample-message', conversationId: 'sample-conversation',
          direction: 'outgoing', text: capture.body?.text ?? '[media]', sentAt: '2026-01-01T00:00:00Z' }],
      }
      const [status, value] = responses[options.path]
      const stream = Readable.from([Buffer.from(JSON.stringify(value))])
      stream.statusCode = status
      queueMicrotask(() => receive(stream))
    }
    return request
  }
  const endpoint = { port: 43001, token: 'sample-credential', identity: 'verified', signal: new AbortController().signal }
  const ssh = { endpoint: async () => endpoint, markOps() {} }
  const messagingProfile = { ...profile, modules: { ...profile.modules, messaging: true },
    guardrails: [{ id: 'sample-block', name: 'Example rule', enabled: true, scope: 'messaging',
      kind: 'forbidden-substring', pattern: 'restricted', message: 'Restricted text' }] }
  const client = new OpsClient({ require: () => messagingProfile }, ssh, () => '', () => {}, async () => false)
  const extensions = await client.host.getExtensions(profile.id)
  assert.deepEqual(extensions.media, { writable: true, manifestFormat: 'canto' })
  assert.deepEqual(extensions.shortcuts, { available: false, count: 0 })
  assert.equal(extensions.messaging.supportsMedia, false)
  assert.deepEqual(await client.messaging.conversations(profile.id), [])
  const legacy = { conversationId: 'sample-conversation', text: 'Example' }
  const response = await client.messaging.send(profile.id, { ...legacy, kind: 'text', idempotencyKey: 'example-key' })
  assert.equal(response.kind, undefined)
  assert.deepEqual(wire.at(-1).body, legacy)
  assert.equal(wire.at(-1).options.headers['Idempotency-Key'], 'example-key')
  assert.equal(wire.at(-1).timeout, 45000)
  const media = { conversationId: 'sample-conversation', kind: 'media', mediaId: 'sample-image' }
  assert.equal((await client.messaging.send(profile.id, media)).text, '[media]')
  assert.deepEqual(wire.at(-1).body, media)
  await assert.rejects(client.messaging.send(profile.id, { ...media, text: 'restricted' }), /Restricted text/)
  assert.equal(wire.length, 4)
})

function transport(port) {
  return {
    child: new EventEmitter(), port, telemetry: { routeId: 'example-route', path: 'unknown' }, closed: false,
    close() { this.closed = true; this.child.emit('close') },
  }
}

test('SSH panel acquisition aborts during base wait while shared SSH continues', { timeout: 1500 }, async () => {
  const base = deferred()
  const seen = []
  openTransport = (_route, signal, destination) => { seen.push({ signal, destination }); return base.promise }
  const ssh = new SshManager(profiles, () => {})
  const controller = new AbortController()
  const pending = ssh.panelPort(profile.id, 'embed:example-panel', panel.remoteHost, panel.remotePort, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(seen.length, 1)
  assert(!seen[0].signal.aborted)
  base.resolve(transport())
  await flush()
  assert.equal(seen.length, 1)
  ssh.dispose()
})

test('cancelled or released SSH forwards cannot close newer leases under the same key', { timeout: 1500 }, async () => {
  const forwards = []
  openTransport = (_route, signal, destination) => {
    if (!destination) return Promise.resolve(transport())
    const pending = deferred()
    forwards.push({ signal, ...pending })
    return pending.promise
  }
  const ssh = new SshManager(profiles, () => {})
  const controller = new AbortController()
  const first = ssh.panelPort(profile.id, 'embed:example-panel', panel.remoteHost, panel.remotePort, controller.signal)
  await flush()
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert(forwards[0].signal.aborted)
  const second = ssh.panelPort(profile.id, 'embed:example-panel', panel.remoteHost, panel.remotePort)
  await flush()
  const old = transport(43001)
  const older = transport(43002)
  forwards[0].resolve(older)
  forwards[1].resolve(old)
  const oldLease = await second
  assert(older.closed)
  assert(!old.closed)
  const third = ssh.panelPort(profile.id, 'embed:example-panel', panel.remoteHost, panel.remotePort)
  await flush()
  const current = transport(43003)
  forwards[2].resolve(current)
  const lease = await third
  oldLease.release()
  assert(old.closed)
  assert(!current.closed)
  assert.equal(lease.port, 43003)
  lease.release()
  assert(current.closed)
  ssh.dispose()
})
