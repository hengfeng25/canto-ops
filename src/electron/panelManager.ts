import { createHash, randomUUID } from 'node:crypto'
import { session, shell, WebContentsView, type BrowserWindow } from 'electron'
import type { PanelBounds, PanelStatus, RemotePanel } from '../shared/types'
import { required } from './demoOps'
import type { ProfileStore } from './profileStore'
import type { SshManager } from './sshManager'

interface PanelAttempt {
  profileId: string
  panelId: string
  attemptId: string
  controller: AbortController
  window: BrowserWindow
  latestBounds: PanelBounds
  pending?: Promise<void>
  view?: WebContentsView
  attached: boolean
  hasPage: boolean
  state: PanelStatus['state']
  url?: string
  blockedUrl?: string
  message?: string
}

interface ExternalPanel {
  profileId: string
  controller: AbortController
  pending: Promise<URL>
}

export class PanelManager {
  private current?: PanelAttempt
  private readonly external = new Map<string, ExternalPanel>()
  private suspended = false
  private windowSuspended = false

  constructor(private readonly profiles: ProfileStore, private readonly ssh: SshManager,
    private readonly getWindow: () => BrowserWindow | undefined,
    private readonly status: (status: PanelStatus) => void = () => {},
    private readonly commandShortcut: () => void = () => {}) {}

  list(id: string): RemotePanel[] { return this.profiles.require(id).panels }

  private panel(profileId: string, panelId: string): RemotePanel {
    const profile = this.profiles.require(profileId)
    if (!profile.modules.panels) throw new Error('Panels are disabled for the profile.')
    return required(profile.panels.find(panel => panel.id === panelId), 'Panel not found.')
  }

  private async url(profileId: string, panel: RemotePanel, mode: 'embed' | 'ext', signal: AbortSignal,
    onTunnelClose?: () => void): Promise<URL> {
    let origin: string
    if (panel.kind === 'ssh-forward') {
      const lease = await this.ssh.panelPort(profileId, `${mode}:${panel.id}`, panel.remoteHost, panel.remotePort, signal)
      lease.signal.throwIfAborted()
      lease.signal.addEventListener('abort', () => { if (!signal.aborted) onTunnelClose?.() }, { once: true })
      origin = 'http://127.0.0.1:' + lease.port
    } else origin = new URL(panel.directUrl).origin
    signal.throwIfAborted()
    const url = new URL(panel.path, origin)
    if (url.origin !== origin || url.username || url.password
        || (panel.kind === 'https-direct' && (panel.approvedOrigin ?? origin) !== origin)) {
      throw new Error('Panel navigation is outside the approved origin.')
    }
    return url
  }

  async show(profileId: string, panelId: string, bounds: PanelBounds): Promise<void> {
    const panel = this.panel(profileId, panelId)
    if (!panel.embeddable) throw new Error('This panel opens in the external browser.')
    const window = required(this.getWindow(), 'The Canto window is unavailable.')
    fitBounds(bounds, window)
    const current = this.current
    if (current?.profileId === profileId && current.panelId === panelId && current.state !== 'error') {
      current.latestBounds = bounds
      this.apply(current)
      return current.pending
    }
    this.hide()
    const attempt: PanelAttempt = {
      profileId, panelId, window, latestBounds: bounds, attemptId: randomUUID(),
      controller: new AbortController(), attached: false, hasPage: false, state: 'opening',
    }
    this.current = attempt
    this.publish(attempt)
    attempt.pending = this.open(attempt, panel)
    return attempt.pending
  }

  private async open(attempt: PanelAttempt, panel: RemotePanel): Promise<void> {
    const { profileId, panelId, controller } = attempt
    const signal = controller.signal
    const fail = (message: string, interrupted = false) => {
      if (signal.aborted || (!interrupted && attempt.state === 'blocked')) return
      attempt.state = 'error'
      attempt.message = message
      attempt.blockedUrl = undefined
      this.release(attempt)
      this.publish(attempt)
    }
    try {
      if (this.profiles.require(profileId).isDemo) {
        attempt.state = 'ready'
        this.publish(attempt)
        return
      }
      const url = await this.url(profileId, panel, 'embed', signal, () => fail('The panel SSH tunnel closed.', true))
      const ssh = panel.kind === 'ssh-forward'
      const identity = createHash('sha256').update(JSON.stringify([profileId, panelId, panel.path, panel.kind,
        panel.remoteHost, panel.remotePort, panel.directUrl, panel.approvedOrigin])).digest('hex')
      const partition = session.fromPartition('persist:canto-panel-' + identity)
      if (ssh) await partition.setProxy({ mode: 'direct' })
      signal.throwIfAborted()
      attempt.url = url.href

      const allowed = (target: string, mainFrame: boolean) => panelAllows(url, ssh, target, mainFrame)
      const block = (target: string) => {
        if (signal.aborted || (attempt.state === 'blocked' && attempt.blockedUrl === target)) return
        attempt.state = 'blocked'
        attempt.blockedUrl = target
        attempt.message = 'Panel navigation is outside the approved origin.'
        this.publish(attempt)
      }
      partition.webRequest.onBeforeRequest((details, callback) => {
        const mainFrame = details.resourceType === 'mainFrame'
        const denied = !allowed(details.url, mainFrame)
        if (denied && mainFrame) block(details.url)
        callback({ cancel: denied })
      })
      partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
      partition.setPermissionCheckHandler(() => false)
      const view = new WebContentsView({ webPreferences: {
        session: partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
        devTools: false, navigateOnDragDrop: false,
      } })
      attempt.view = view
      const contents = view.webContents
      const blockDownload = (event: { preventDefault(): void }) => event.preventDefault()
      partition.on('will-download', blockDownload)
      contents.once('destroyed', () => partition.removeListener('will-download', blockDownload))
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      const navigate = (event: { preventDefault(): void }, target: string, mainFrame: boolean) => {
        if (allowed(target, mainFrame)) return
        event.preventDefault()
        if (mainFrame) block(target)
      }
      contents.on('will-navigate', event => navigate(event, event.url, true))
      contents.on('will-frame-navigate', event => navigate(event, event.url, event.isMainFrame))
      contents.on('will-redirect', event => navigate(event, event.url, event.isMainFrame))
      contents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && input.key.toLowerCase() === 'k' && (input.control || input.meta)
            && !input.alt && !input.shift) {
          event.preventDefault()
          if (!input.isAutoRepeat) this.commandShortcut()
        }
      })
      const ready = () => {
        const target = !signal.aborted && contents.getURL()
        if (!target || !allowed(target, true) || (attempt.hasPage && attempt.url === target)) return
        attempt.hasPage = true
        attempt.url = target
        attempt.state = 'ready'
        attempt.blockedUrl = undefined
        attempt.message = undefined
        this.apply(attempt)
        this.publish(attempt)
      }
      contents.on('dom-ready', ready)
      contents.on('did-navigate', (_event, target) => {
        if (allowed(target, true)) ready()
      })
      contents.on('did-finish-load', ready)
      contents.on('did-navigate-in-page', (_event, _url, mainFrame) => { if (mainFrame) ready() })
      contents.on('did-fail-load', (_event, code, _description, _url, mainFrame) => {
        if (mainFrame && code !== -3) fail('The panel could not be loaded.')
      })
      contents.on('render-process-gone', () => fail('The panel process closed.', true))
      try {
        await contents.loadURL(url.href)
        ready()
      }
      catch (error) {
        // A new same-origin navigation can cancel the original load. Its events still own the view.
        const interrupted = (error as { errno?: number; code?: string } | null)?.errno === -3
          || (error as { code?: string } | null)?.code === 'ERR_ABORTED'
        if (!interrupted) throw error
      }
    } catch {
      fail('The panel could not be opened.')
    }
  }

  private isSuspended(attempt: PanelAttempt): boolean {
    return this.suspended || this.windowSuspended || attempt.window.isDestroyed()
      || !attempt.window.isVisible() || attempt.window.isMinimized()
  }

  private publish(attempt: PanelAttempt): void {
    const { profileId, panelId, attemptId, url, message, blockedUrl } = attempt
    const state = (attempt.state === 'opening' || attempt.state === 'ready') && this.isSuspended(attempt)
      ? 'suspended' : attempt.state
    this.status({ profileId, panelId, attemptId, state, ...(url && { url }),
      ...(message && { message }), ...(blockedUrl && { blockedUrl }) })
  }

  private apply(attempt: PanelAttempt): void {
    const { view, window } = attempt
    if (!view || !attempt.hasPage || view.webContents.isDestroyed() || window.isDestroyed()) return
    if (this.isSuspended(attempt)) {
      if (attempt.attached) window.contentView.removeChildView(view)
      attempt.attached = false
      return
    }
    view.setBounds(fitBounds(attempt.latestBounds, window))
    if (!attempt.attached) window.contentView.addChildView(view)
    attempt.attached = true
  }

  suspend(suspended: boolean): void {
    if (typeof suspended !== 'boolean') throw new Error('Invalid panel suspension.')
    if (this.suspended === suspended) return
    this.suspended = suspended
    this.refreshVisibility()
  }

  suspendWindow(suspended: boolean): void {
    this.windowSuspended = suspended
    this.refreshVisibility()
  }

  private refreshVisibility(): void {
    if (!this.current) return
    this.apply(this.current)
    this.publish(this.current)
  }

  private release(attempt: PanelAttempt): void {
    attempt.controller.abort()
    const { view, window } = attempt
    if (!view) return
    if (attempt.attached && !window.isDestroyed()) window.contentView.removeChildView(view)
    attempt.attached = false
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }

  hide(): void {
    const attempt = this.current
    this.current = undefined
    if (!attempt) return
    this.release(attempt)
    this.status({ profileId: attempt.profileId, panelId: attempt.panelId, attemptId: attempt.attemptId, state: 'idle' })
  }

  async reload(profileId: string, panelId: string): Promise<void> {
    this.panel(profileId, panelId)
    const attempt = this.current
    if (attempt?.profileId !== profileId || attempt.panelId !== panelId) return
    if (attempt.state === 'error' || attempt.state === 'blocked') {
      const bounds = attempt.latestBounds
      this.hide()
      await this.show(profileId, panelId, bounds)
    } else attempt.view?.webContents.reload()
  }

  async openExternal(profileId: string, panelId: string): Promise<void> {
    const panel = this.panel(profileId, panelId)
    if (this.profiles.require(profileId).isDemo) return
    if (panel.kind === 'https-direct') {
      await shell.openExternal((await this.url(profileId, panel, 'ext', new AbortController().signal)).href)
      return
    }
    const key = this.externalKey(profileId, panelId)
    let entry = this.external.get(key)
    if (!entry) {
      const controller = new AbortController()
      const close = () => {
        if (this.external.get(key)?.controller === controller) this.closeExternal(profileId, panelId)
      }
      entry = { profileId, controller, pending: this.url(profileId, panel, 'ext', controller.signal, close) }
      this.external.set(key, entry)
    }
    try {
      const url = await entry.pending
      entry.controller.signal.throwIfAborted()
      await shell.openExternal(url.href)
    } catch {
      if (!entry.controller.signal.aborted && this.external.get(key) === entry) {
        this.closeExternal(profileId, panelId)
        throw new Error('The external panel could not be opened.')
      }
    }
  }

  private externalKey(profileId: string, panelId: string): string {
    return profileId + ':' + panelId
  }

  closeExternal(profileId: string, panelId: string): void {
    const key = this.externalKey(profileId, panelId)
    const entry = this.external.get(key)
    this.external.delete(key)
    entry?.controller.abort()
  }

  closeProfile(profileId: string): void {
    if (this.current?.profileId === profileId) this.hide()
    this.closeProfileExternal(profileId)
  }

  closeProfileExternal(profileId: string): void {
    for (const [key, entry] of this.external) if (entry.profileId === profileId) {
      this.external.delete(key)
      entry.controller.abort()
    }
  }

  dispose(): void {
    this.hide()
    for (const entry of this.external.values()) entry.controller.abort()
    this.external.clear()
  }
}

function panelAllows(origin: URL, ssh: boolean, input: string, mainFrame: boolean): boolean {
  try {
    const target = new URL(input)
    if (!mainFrame && (target.href === 'about:blank' || target.protocol === 'data:')) return true
    if (!mainFrame && target.protocol === 'blob:') return panelAllows(origin, ssh, target.origin, true)
    if (target.username || target.password) return false
    if (!mainFrame && target.protocol === 'ws:') target.protocol = 'http:'
    if (!mainFrame && target.protocol === 'wss:') target.protocol = 'https:'
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false
    return target.origin === origin.origin || (ssh && target.protocol === origin.protocol
      && target.hostname === 'localhost' && target.port === origin.port)
  } catch { return false }
}

function fitBounds(bounds: PanelBounds, window: BrowserWindow): PanelBounds {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
      || bounds.x < 0 || bounds.y < 0 || bounds.width < 0 || bounds.height < 0) throw new Error('Invalid panel bounds.')
  const [width, height] = window.getContentSize()
  const x = Math.min(Math.round(bounds.x), width)
  const y = Math.min(Math.round(bounds.y), height)
  return { x, y, width: Math.min(Math.round(bounds.width), width - x), height: Math.min(Math.round(bounds.height), height - y) }
}
