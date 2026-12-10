import { session, shell, WebContentsView, type BrowserWindow } from 'electron'
import type { PanelBounds, RemotePanel } from '../shared/types'
import { required } from './demoOps'
import type { ProfileStore } from './profileStore'
import type { SshManager } from './sshManager'

interface VisiblePanel {
  profileId: string
  panelId: string
  window: BrowserWindow
  view: WebContentsView
}

export class PanelManager {
  private visible?: VisiblePanel
  private revision = 0
  private pending?: { profileId: string; panelId: string }

  constructor(private readonly profiles: ProfileStore, private readonly ssh: SshManager,
    private readonly getWindow: () => BrowserWindow | undefined) {}

  list(id: string): RemotePanel[] { return this.profiles.require(id).panels }

  private panel(profileId: string, panelId: string): RemotePanel {
    const profile = this.profiles.require(profileId)
    if (!profile.modules.panels) throw new Error('Panels are disabled for the profile.')
    return required(profile.panels.find(panel => panel.id === panelId), 'Panel not found.')
  }

  private async url(profileId: string, panel: RemotePanel, external = false): Promise<URL> {
    if (this.profiles.require(profileId).isDemo) throw new Error('This panel is simulated in Demo Mode.')
    const origin = panel.kind === 'https-direct' ? new URL(panel.directUrl).origin
      : 'http://127.0.0.1:' + await this.ssh.panelPort(profileId, external ? 'external-' + panel.id : panel.id, panel.remoteHost, panel.remotePort)
    const url = new URL(panel.path, origin)
    if (url.origin !== origin || (panel.kind === 'https-direct' && (panel.approvedOrigin ?? origin) !== origin)) {
      throw new Error('Panel navigation is outside the approved origin.')
    }
    return url
  }

  async show(profileId: string, panelId: string, bounds: PanelBounds): Promise<void> {
    const panel = this.panel(profileId, panelId)
    if (!panel.embeddable) throw new Error('This panel opens in the external browser.')
    const window = required(this.getWindow(), 'The Canto window is unavailable.')
    if (!window.isVisible() || window.isMinimized()) return
    const position = fitBounds(bounds, window)
    const current = this.visible
    if (current?.profileId === profileId && current.panelId === panelId) {
      current.view.setBounds(position)
      return
    }
    this.hide()
    const revision = this.revision
    this.pending = { profileId, panelId }
    try {
      if (this.profiles.require(profileId).isDemo) return
      const url = await this.url(profileId, panel)
      if (revision !== this.revision || !window.isVisible() || window.isMinimized()) {
        if (this.pending?.profileId !== profileId || this.pending.panelId !== panelId) this.ssh.closePanel(profileId, panelId)
        return
      }
      const partition = session.fromPartition('persist:canto-panel-' + profileId + '-' + panelId)
      const allowed = (input: string): boolean => {
        try {
          const target = new URL(input)
          if (target.protocol === 'ws:') target.protocol = 'http:'
          if (target.protocol === 'wss:') target.protocol = 'https:'
          return !target.username && !target.password && target.origin === url.origin
        } catch { return false }
      }
      partition.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowed(details.url) }))
      partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
      partition.setPermissionCheckHandler(() => false)
      const view = new WebContentsView({ webPreferences: {
        session: partition, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
        devTools: false, navigateOnDragDrop: false,
      } })
      const contents = view.webContents
      const blockDownload = (event: { preventDefault(): void }) => event.preventDefault()
      partition.on('will-download', blockDownload)
      contents.once('destroyed', () => partition.removeListener('will-download', blockDownload))
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      contents.on('will-navigate', (event, target) => { if (!allowed(target)) event.preventDefault() })
      contents.on('will-frame-navigate', event => { if (!allowed(event.url)) event.preventDefault() })
      contents.on('will-redirect', (event, target) => { if (!allowed(target)) event.preventDefault() })
      contents.on('render-process-gone', () => { if (this.visible?.view === view) this.hide() })
      this.visible = { profileId, panelId, window, view }
      window.contentView.addChildView(view)
      view.setBounds(position)
      await contents.loadURL(url.href)
    } catch {
      if (revision === this.revision) {
        this.hide()
        throw new Error('The panel could not be opened.')
      }
    } finally {
      if (revision === this.revision) this.pending = undefined
    }
  }

  hide(): void {
    this.revision++
    const pending = this.pending
    this.pending = undefined
    if (pending) this.ssh.closePanel(pending.profileId, pending.panelId)
    const current = this.visible
    this.visible = undefined
    if (!current) return
    if (!current.window.isDestroyed()) current.window.contentView.removeChildView(current.view)
    if (!current.view.webContents.isDestroyed()) current.view.webContents.close()
    this.ssh.closePanel(current.profileId, current.panelId)
  }

  async reload(profileId: string, panelId: string): Promise<void> {
    this.panel(profileId, panelId)
    if (this.visible?.profileId === profileId && this.visible.panelId === panelId) this.visible.view.webContents.reload()
  }

  async openExternal(profileId: string, panelId: string): Promise<void> {
    const panel = this.panel(profileId, panelId)
    if (this.profiles.require(profileId).isDemo) return
    await shell.openExternal((await this.url(profileId, panel, true)).href)
  }
}

function fitBounds(bounds: PanelBounds, window: BrowserWindow): PanelBounds {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
      || bounds.x < 0 || bounds.y < 0 || bounds.width < 0 || bounds.height < 0) throw new Error('Invalid panel bounds.')
  const [width, height] = window.getContentSize()
  const x = Math.min(Math.round(bounds.x), width)
  const y = Math.min(Math.round(bounds.y), height)
  return { x, y, width: Math.min(Math.round(bounds.width), width - x), height: Math.min(Math.round(bounds.height), height - y) }
}
