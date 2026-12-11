import type { CantoApi } from '../shared/types'

export type InvokeApi = {
  [Group in keyof CantoApi]: {
    [Method in keyof CantoApi[Group] as CantoApi[Group][Method] extends (...args: never[]) => Promise<unknown>
      ? Method : never]: CantoApi[Group][Method]
  }
}

export const events = {
  connection: 'canto:event.connection', backup: 'canto:event.backup', maximize: 'canto:event.maximize',
  panelStatus: 'canto:event.panelStatus', commandShortcut: 'canto:event.commandShortcut',
  log: 'canto:event.log', startLogs: 'canto:logs.start', stopLogs: 'canto:logs.stop',
} as const
