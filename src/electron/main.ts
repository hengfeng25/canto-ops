import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, session, shell, Tray,
  type IpcMainEvent, type IpcMainInvokeEvent,
} from 'electron'
import { mkdirSync, readFileSync } from 'node:fs'
import { open, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { InstallOptions, InstallPreset, Unsubscribe } from '../shared/types'
import { events, type InvokeApi } from './ipc'
import { OpsClient } from './opsClient'
import { PanelManager } from './panelManager'
import { ProfileStore } from './profileStore'
import { isId, isObject, isPort } from './profileValidation'
import { scheduleNotifications } from './reminders'
import { SshManager } from './sshManager'

app.setName('Canto')
app.setAppUserModelId('org.cantoops.desktop')
const userData = join(app.getPath('appData'), 'CantoOps')
const sessionData = join(userData, 'session')
mkdirSync(sessionData, { recursive: true })
app.setPath('userData', userData)
app.setPath('sessionData', sessionData)

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => showWindow())
  void app.whenReady().then(start).catch(() => {
    dialog.showErrorBox('Canto', 'Canto could not start. Check the local profile and settings files.')
    app.quit()
  })
}

let window: BrowserWindow | undefined
let tray: Tray | undefined
let quitting = false

function showWindow(): void {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

function icon(name: string) {
  const candidates = [
    join(process.resourcesPath, 'icons', name),
    join(app.getAppPath(), 'build', name),
  ]
  for (const file of candidates) {
    try {
      const icon = nativeImage.createFromBuffer(readFileSync(file))
      if (!icon.isEmpty()) return icon
    } catch { /* The packaged and development layouts use different icon paths. */ }
  }
  return undefined
}

function installCommand(preset: InstallPreset, options: InstallOptions): string {
  if (!['minimal-vps', 'docker-systemd', 'resident-os'].includes(preset) || !isObject(options)
      || Object.keys(options).some(key => key !== 'port')) throw new Error('Invalid install options.')
  const port = options.port ?? 18090
  if (!isPort(port)) throw new Error('Invalid daemon port.')
  return '# Run from the Canto checkout as the SSH account that Canto will use.\n'
    + 'sudo bash ./host/install.sh --preset ' + preset + ' --port ' + port
    + ' --user canto-ops --ssh-user "$(id -un)" --yes'
}

function rendererUrl(): URL {
  const override = process.env.CANTO_RENDERER_URL ?? process.env.VITE_DEV_SERVER_URL
  if (override && !app.isPackaged) {
    const url = new URL(override)
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        || url.username || url.password) throw new Error('Invalid development renderer URL.')
    return url
  }
  return pathToFileURL(join(app.getAppPath(), 'dist-renderer', 'index.html'))
}

async function start(): Promise<void> {
  const profiles = new ProfileStore(userData)
  const url = rendererUrl()
  const subscriptions = new Map<number, { stop: Unsubscribe; profileId: string }>()
  const broadcast = (channel: string, ...args: unknown[]) => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, ...args)
  }
  const ssh = new SshManager(profiles, state => broadcast(events.connection, state))
  const downloadDir = () => profiles.getSettings().backupDownloadDir || app.getPath('downloads')
  const ops = new OpsClient(profiles, ssh, downloadDir, progress => broadcast(events.backup, progress), async messages => {
    if (!window || window.isDestroyed()) return false
    const result = await dialog.showMessageBox(window, {
      type: 'warning', message: 'A profile guardrail requires approval.', detail: messages.join('\n'),
      buttons: ['Cancel', 'Approve'], defaultId: 0, cancelId: 0, noLink: true,
    })
    return result.response === 1
  })
  const panels = new PanelManager(profiles, ssh, () => window,
    status => broadcast(events.panelStatus, status), () => broadcast(events.commandShortcut))
  const stopLogs = (profileId?: string) => {
    for (const [id, subscription] of subscriptions) if (profileId === undefined || subscription.profileId === profileId) {
      subscription.stop()
      subscriptions.delete(id)
    }
  }
  const disconnect = (id: string) => {
    stopLogs(id)
    panels.closeProfile(id)
    return ssh.disconnect(id)
  }
  const activate = (id: string) => {
    const profile = profiles.require(id)
    if (!profile.isDemo && profile.routes.length && ssh.get(id).ssh !== 'connected' && ssh.get(id).ssh !== 'connecting') {
      void ssh.diagnose(id).catch(() => {})
    }
  }
  const settings = profiles.getSettings()
  window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 850, minHeight: 580, show: false, frame: false, backgroundColor: '#12151d',
    title: 'Canto', icon: icon('canto.png'),
    webPreferences: {
      preload: join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, webSecurity: true, navigateOnDragDrop: false,
    },
  })
  const sender = window.webContents
  const renderLocation = (value: string) => {
    try {
      const input = new URL(value)
      return input.protocol === url.protocol && input.host === url.host && input.pathname === url.pathname
        && input.username === url.username && input.password === url.password
    } catch { return false }
  }
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent) => event.sender === sender && event.senderFrame === sender.mainFrame
    && renderLocation(event.senderFrame.url)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  sender.setWindowOpenHandler(() => ({ action: 'deny' }))
  sender.on('will-attach-webview', event => event.preventDefault())
  sender.on('will-navigate', (event, target) => { if (!renderLocation(target)) event.preventDefault() })
  sender.on('will-redirect', (event, target) => { if (!renderLocation(target)) event.preventDefault() })
  sender.on('did-start-navigation', (_event, _target, inPlace, mainFrame) => { if (mainFrame && !inPlace) { stopLogs(); panels.hide() } })
  sender.on('render-process-gone', () => { stopLogs(); panels.hide() })
  window.on('hide', () => panels.suspendWindow(true))
  window.on('minimize', () => panels.suspendWindow(true))
  window.on('show', () => panels.suspendWindow(false))
  window.on('restore', () => panels.suspendWindow(false))
  window.on('maximize', () => broadcast(events.maximize, true))
  window.on('unmaximize', () => broadcast(events.maximize, false))
  window.on('close', event => {
    if (!quitting && tray && profiles.getSettings().closeToTray) {
      event.preventDefault()
      window?.hide()
    }
  })
  window.on('closed', () => { panels.hide(); stopLogs(); window = undefined })
  window.once('ready-to-show', showWindow)

  const importToken = async () => {
    const owner = window
    const id = profiles.getActiveId()
    if (!owner || !id || profiles.require(id).isDemo) {
      dialog.showErrorBox('Canto', 'Select a real host profile before importing a bearer token.')
      return
    }
    try {
      const picked = await dialog.showOpenDialog(owner, {
        title: 'Import the active profile bearer token', properties: ['openFile'],
      })
      if (picked.canceled) return
      const handle = await open(picked.filePaths[0], 'r')
      try {
        const stat = await handle.stat()
        if (!stat.isFile() || stat.size > 4098) throw new Error('Invalid credential file.')
        const buffer = Buffer.alloc(4099)
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
        if (bytesRead > 4098) throw new Error('Invalid credential file.')
        profiles.storeToken(id, buffer.subarray(0, bytesRead).toString('utf8').trim())
        buffer.fill(0)
      } finally { await handle.close() }
      disconnect(id)
      activate(id)
      await dialog.showMessageBox(owner, { type: 'info', message: 'The bearer token was saved in secure storage.' })
    } catch {
      dialog.showErrorBox('Canto', 'The token file could not be imported. Check the file and secure credential storage.')
    }
  }

  const trayIcon = icon('canto-tray.png') ?? icon('canto.png')
  if (trayIcon) {
    tray = new Tray(trayIcon)
    tray.setToolTip('Canto')
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Canto', click: showWindow },
      { label: 'Import bearer token for active profile', click: () => { void importToken() } },
      { role: 'quit', label: 'Quit Canto' },
    ]))
    tray.on('click', showWindow)
  }

  const api: InvokeApi = {
    profiles: {
      list: async () => profiles.list(), get: async id => profiles.get(id),
      create: async input => {
        const profile = profiles.create(input)
        panels.hide()
        activate(profile.id)
        return profile
      },
      update: async (id, patch) => {
        if (!isObject(patch)) throw new Error('Invalid profile changes.')
        const before = profiles.require(id)
        const after = profiles.update(id, patch)
        panels.closeProfileExternal(id)
        if (JSON.stringify(before.routes) !== JSON.stringify(after.routes) || JSON.stringify(before.ops) !== JSON.stringify(after.ops)) {
          disconnect(id)
          if (profiles.getActiveId() === id) activate(id)
        } else if (before.modules.panels !== after.modules.panels || JSON.stringify(before.panels) !== JSON.stringify(after.panels)) {
          panels.closeProfile(id)
        }
        return after
      },
      remove: async id => {
        if (!profiles.get(id)) return
        if (profiles.require(id).isDemo) throw new Error('Demo profiles are managed by Demo Mode.')
        disconnect(id)
        profiles.remove(id)
        const active = profiles.getActiveId()
        if (active) activate(active)
      },
      setActive: async id => { if (profiles.getActiveId() !== id) panels.hide(); profiles.setActive(id); activate(id) },
      getActiveId: async () => profiles.getActiveId(), exportSanitized: async id => profiles.exportSanitized(id),
      importJson: async raw => {
        const profile = profiles.importJson(raw)
        panels.hide()
        activate(profile.id)
        return profile
      },
      enterDemoMode: async () => { panels.hide(); return profiles.enterDemoMode() },
      resetDemo: async () => {
        panels.hide()
        for (const profile of profiles.demo?.profiles ?? []) stopLogs(profile.id)
        return profiles.resetDemo()
      },
    },
    wizard: {
      testSshRoute: route => ssh.testSshRoute(route), testOpsDaemon: (route, config) => ssh.testOpsDaemon(route, config),
      generateInstallSnippet: async (preset, options) => installCommand(preset, options),
    },
    connection: {
      get: async id => ssh.get(id), diagnose: id => ssh.diagnose(id),
      reconnect: id => { panels.closeProfile(id); return ssh.reconnect(id) },
      disconnect: async id => disconnect(id),
    },
    host: ops.host, documents: ops.documents, memory: ops.memory, model: ops.model,
    media: ops.media, messaging: ops.messaging, shortcuts: ops.shortcuts, logs: {},
    backups: {
      list: id => ops.listBackups(id), create: id => ops.prepareBackup(id), download: (id, backup) => ops.download(id, backup),
      openFolder: async () => {
        const directory = downloadDir()
        try {
          await mkdir(directory, { recursive: true })
          if (await shell.openPath(directory)) throw new Error()
        } catch { throw new Error('The backup download folder could not be opened.') }
      },
    },
    panels: {
      list: async id => panels.list(id), show: (id, panel, bounds) => panels.show(id, panel, bounds),
      hide: async () => panels.hide(), reload: (id, panel) => panels.reload(id, panel),
      openExternal: (id, panel) => panels.openExternal(id, panel),
      closeExternal: async (id, panel) => panels.closeExternal(id, panel),
      suspend: async suspended => panels.suspend(suspended),
    },
    diagnostics: {
      exportRedacted: async id => {
        const profile = profiles.require(id)
        const { state, checks } = await ssh.diagnose(id)
        return JSON.stringify({
          formatVersion: 1, exportedAt: new Date().toISOString(), applicationVersion: app.getVersion(),
          platform: process.platform, preset: profile.preset, demo: profile.isDemo === true,
          routes: profile.routes.map(route => ({ mode: route.mode, kind: route.kind, autoBind: route.autoBindTailscale === true })),
          connection: { phase: state.phase, ssh: state.ssh, ops: state.ops,
            path: state.route?.path, latencyMs: state.route?.latencyMs },
          checks,
        }, null, 2)
      },
    },
    settings: {
      get: async () => profiles.getSettings(),
      update: async patch => {
        const next = profiles.updateSettings(patch)
        if (patch.autoStart !== undefined && ['win32', 'darwin'].includes(process.platform)) {
          app.setLoginItemSettings({ openAtLogin: next.autoStart })
        }
        return next
      },
    },
    window: {
      minimize: async () => { window?.minimize() },
      toggleMaximize: async () => {
        if (!window) return false
        if (window.isMaximized()) { window.unmaximize(); return false }
        window.maximize()
        return true
      },
      close: async () => { window?.close() },
      isMaximized: async () => window?.isMaximized() ?? false,
    },
  }

  for (const [group, methods] of Object.entries(api)) for (const [name, method] of Object.entries(methods)) {
    ipcMain.handle('canto:' + group + '.' + name, async (event, ...args: unknown[]) => {
      if (!trusted(event)) throw new Error('Untrusted IPC sender.')
      try { return await (method as (...parameters: unknown[]) => Promise<unknown>)(...args) }
      catch (error) {
        // Never expose filesystem error paths, remote error bodies, or command output.
        if (error instanceof Error && !('code' in error) && error.name === 'Error') throw error
        throw new Error('Canto could not complete the operation.')
      }
    })
  }

  ipcMain.on(events.startLogs, (event, id: unknown, profileId: unknown, sources: unknown) => {
    if (!trusted(event) || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 || subscriptions.has(id)
        || !isId(profileId) || !Array.isArray(sources) || sources.length > 64 || !sources.every(isId)
        || subscriptions.size >= 32) return
    try {
      const stop = ops.subscribe(profileId, sources, entry => broadcast(events.log, entry, id))
      subscriptions.set(id, { stop, profileId })
    } catch { /* Invalid subscriptions have no event output. */ }
  })
  ipcMain.on(events.stopLogs, (event, id: unknown) => {
    if (!trusted(event) || typeof id !== 'number') return
    subscriptions.get(id)?.stop()
    subscriptions.delete(id)
  })

  if (['win32', 'darwin'].includes(process.platform) && settings.autoStart) app.setLoginItemSettings({ openAtLogin: true })
  const stopReminders = scheduleNotifications(profiles, ssh, ops)
  app.on('activate', showWindow)
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => {
    quitting = true
    stopLogs()
    stopReminders()
    panels.dispose()
    ssh.dispose()
    tray?.destroy()
    tray = undefined
  })
  await window.loadURL(url.href)
  const active = profiles.getActiveId()
  if (active) activate(active)
}
