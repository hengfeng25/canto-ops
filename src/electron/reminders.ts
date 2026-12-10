import { Notification, powerMonitor } from 'electron'
import type { HostStatus, Reminder } from '../shared/types'
import type { OpsClient } from './opsClient'
import type { ProfileStore } from './profileStore'
import { redactText } from './redaction'
import type { SshManager } from './sshManager'

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
function localTime(now: Date, rule: Reminder) {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: rule.timezone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
    hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now)
  const get = (type: Intl.DateTimeFormatPartTypes) => time.find(part => part.type === type)?.value
  return { date: [get('year'), get('month'), get('day')].join('-'), time: [get('hour'), get('minute')].join(':'),
    day: weekdays.indexOf(get('weekday') ?? '') }
}

function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title: redactText(title), body: redactText(body) }).show()
}

export function scheduleNotifications(profiles: ProfileStore, ssh: SshManager, ops: OpsClient): () => void {
  const delivered = new Map<string, string>()
  const alerts = new Map<string, Set<string>>()
  let nextStatus = 0
  let polling = false
  let stopped = false

  const inspect = (id: string, status: HostStatus) => {
    if (stopped || profiles.getActiveId() !== id) return
    const preferences = profiles.getSettings()
    const active = new Set<string>()
    const previous = alerts.get(id) ?? new Set<string>()
    const report = (key: string, title: string, message: string) => {
      active.add(key)
      if (!previous.has(key)) notify(title, message)
    }
    if (preferences.notifyServiceDown) for (const service of status.services) {
      if (['stopped', 'failed', 'degraded'].includes(service.state)) {
        report(service.id, 'Canto service alert', service.name + ' is ' + service.state + '.')
      }
    }
    const { resources } = status
    const percent = (used: number, total: number) => total > 0 ? 100 * used / total : 0
    if (preferences.notifyHighResource) {
      const readings = { CPU: resources.cpuPercent, Memory: percent(resources.memoryUsedBytes, resources.memoryTotalBytes),
        Disk: percent(resources.diskUsedBytes, resources.diskTotalBytes) }
      for (const [label, usage] of Object.entries(readings)) if (usage >= 90) {
        report('resource:' + label, 'Canto resource alert', label + ' usage is ' + Math.round(usage) + '%.')
      }
    }
    alerts.set(id, active)
  }

  const tick = () => {
    const id = profiles.getActiveId()
    if (!id) return
    const profile = profiles.get(id)
    if (!profile) return
    const settings = profiles.getSettings()
    const now = new Date()
    if (settings.notifyReminders) for (const reminder of profile.reminders) {
      if (!reminder.enabled) continue
      const local = localTime(now, reminder)
      const key = id + '/' + reminder.id
      const previous = delivered.get(key)
      if (!reminder.daysOfWeek.some(day => day === local.day) || local.time < reminder.timeHHMM
        || (previous && previous >= local.date)) continue
      delivered.set(key, local.date)
      notify(reminder.label, reminder.message)
    }
    if (polling || Date.now() < nextStatus || (!settings.notifyServiceDown && !settings.notifyHighResource)
        || ssh.get(id).ssh !== 'connected' || (!profile.ops.enabled && !profile.isDemo)) return
    polling = true
    nextStatus = Date.now() + 60000
    void ops.host.getStatus(id).then(status => inspect(id, status)).catch(() => {}).finally(() => { polling = false })
  }

  const resume = () => { nextStatus = 0; tick() }
  const timer = setInterval(tick, 15000)
  powerMonitor.on('resume', resume)
  tick()
  return () => { stopped = true; clearInterval(timer); powerMonitor.removeListener('resume', resume) }
}
