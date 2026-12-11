import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { CantoApi, Unsubscribe } from '../shared/types'

// A sandboxed preload can only require Electron's built-ins.
const methods = {
  profiles: ['list', 'get', 'create', 'update', 'remove', 'setActive', 'getActiveId', 'exportSanitized',
    'importJson', 'enterDemoMode', 'resetDemo'],
  wizard: ['testSshRoute', 'testOpsDaemon', 'generateInstallSnippet'],
  connection: ['get', 'diagnose', 'reconnect', 'disconnect'],
  host: ['getHealth', 'getCapabilities', 'getExtensions', 'getStatus', 'prepareAction', 'commitAction', 'getJob'],
  documents: ['list', 'get', 'save'],
  memory: ['tree', 'read', 'history', 'diff'],
  model: ['get', 'switchPreset', 'getAgentConfig', 'patchAgentConfig'],
  media: ['list', 'thumbnail', 'upload', 'update', 'remove'],
  messaging: ['conversations', 'send'],
  shortcuts: ['list', 'prepare', 'run', 'getRun'],
  backups: ['list', 'create', 'download', 'openFolder'],
  logs: [],
  panels: ['list', 'show', 'hide', 'reload', 'openExternal', 'closeExternal', 'suspend'],
  diagnostics: ['exportRedacted'],
  settings: ['get', 'update'],
  window: ['minimize', 'toggleMaximize', 'close', 'isMaximized'],
} as const satisfies { [G in keyof CantoApi]: readonly (keyof CantoApi[G])[] }

type Invokers = { [G in keyof typeof methods]: Pick<CantoApi[G], Extract<(typeof methods)[G][number], keyof CantoApi[G]>> }

const invokers = Object.fromEntries(Object.entries(methods).map(([group, names]) => [
  group, Object.fromEntries(names.map(name => [name, (...args: unknown[]) => ipcRenderer.invoke('canto:' + group + '.' + name, ...args)])),
])) as Invokers

type EventChannel = 'canto:event.connection' | 'canto:event.backup' | 'canto:event.maximize' | 'canto:event.log'
  | 'canto:event.panelStatus' | 'canto:event.commandShortcut'

function subscribe<T>(channel: EventChannel, callback: (payload: T) => void, filter?: number): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: T, subscription?: number) => {
    if (subscription === filter) callback(payload)
  }
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

let nextSubscription = 0
const api: CantoApi = {
  ...invokers,
  connection: { ...invokers.connection, onChange: callback => subscribe('canto:event.connection', callback) },
  backups: { ...invokers.backups, onProgress: callback => subscribe('canto:event.backup', callback) },
  panels: { ...invokers.panels, onStatus: callback => subscribe('canto:event.panelStatus', callback),
    onCommandShortcut: callback => subscribe('canto:event.commandShortcut', callback) },
  window: { ...invokers.window, onMaximizeChange: callback => subscribe('canto:event.maximize', callback) },
  logs: {
    subscribe(profileId, sources, callback) {
      const id = ++nextSubscription
      const remove = subscribe('canto:event.log', callback, id)
      ipcRenderer.send('canto:logs.start', id, profileId, sources)
      let active = true
      return () => {
        if (!active) return
        active = false
        remove()
        ipcRenderer.send('canto:logs.stop', id)
      }
    },
  },
}

contextBridge.exposeInMainWorld('canto', api)
