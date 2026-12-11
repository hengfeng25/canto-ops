import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { createDemoState, type DemoProfile, type DemoState } from '../shared/demoFixtures'
import type { GlobalSettings, HostProfile, ProfileCreateInput, ProfilePatch } from '../shared/types'
import { isId, isObject, validateProfile } from './profileValidation'
import { redactText } from './redaction'

export const defaults: GlobalSettings = {
  language: 'en', theme: 'dark', autoStart: false, closeToTray: true,
  notifyServiceDown: true, notifyReminders: true, notifyHighResource: true, backupDownloadDir: '', soundEffects: false,
}

function readJson(path: string): unknown {
  try { return JSON.parse(readFileSync(path, 'utf8')) as unknown }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new Error('A Canto settings file could not be read.')
  }
}

function atomicJson(path: string, value: unknown): void {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx', flush: true })
    renameSync(temporary, path)
  } finally { rmSync(temporary, { force: true }) }
}

function validateSettings(value: unknown): Partial<GlobalSettings> {
  if (!isObject(value)) throw new Error('Invalid global settings.')
  for (const [key, item] of Object.entries(value)) {
    const fallback = defaults[key as keyof GlobalSettings]
    if (!Object.hasOwn(defaults, key) || typeof item !== typeof fallback
      || (key === 'language' && item !== 'en' && item !== 'zh-CN')
      || (key === 'theme' && item !== 'light' && item !== 'dark')) throw new Error('Invalid global settings.')
  }
  return value
}

function storageAvailable(): boolean {
  return safeStorage.isEncryptionAvailable()
    && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
}

export class ProfileStore {
  private profiles: HostProfile[] = []
  private savedActive: string | null = null
  private active: string | null = null
  private settings: GlobalSettings
  private readonly profilesPath: string
  private readonly settingsPath: string
  private readonly tokenDir: string
  demo: DemoState | null = null

  constructor(directory: string) {
    mkdirSync(directory, { recursive: true })
    this.profilesPath = join(directory, 'profiles.json')
    this.settingsPath = join(directory, 'settings.json')
    this.tokenDir = join(directory, 'credentials')
    const disk = readJson(this.profilesPath)
    if (disk !== undefined) {
      if (!isObject(disk) || !Array.isArray(disk.profiles)) throw new Error('Invalid profiles file.')
      const profiles = disk.profiles.map(validateProfile)
      if (profiles.some(profile => profile.isDemo) || new Set(profiles.map(profile => profile.id)).size !== profiles.length) {
        throw new Error('Invalid stored profile IDs.')
      }
      this.profiles = profiles
      if (profiles.some(profile => profile.id === disk.activeProfileId)) this.savedActive = disk.activeProfileId as string
    } else this.saveProfiles([], null)
    this.active = this.savedActive
    const settings = readJson(this.settingsPath)
    this.settings = { ...defaults, ...(settings === undefined ? {} : validateSettings(settings)) }
    if (settings === undefined) atomicJson(this.settingsPath, this.settings)
  }

  private saveProfiles(profiles: HostProfile[], activeProfileId: string | null): void {
    atomicJson(this.profilesPath, { profiles, activeProfileId })
    this.profiles = profiles
    this.savedActive = activeProfileId
  }

  list(): HostProfile[] { return [...this.profiles, ...(this.demo?.profiles ?? [])] }
  get(id: string): HostProfile | null { return this.list().find(profile => profile.id === id) ?? null }
  require(id: string): HostProfile {
    const profile = this.get(id)
    if (!profile) throw new Error('Profile not found.')
    return profile
  }
  getActiveId(): string | null { return this.active }

  setActive(id: string): void {
    const profile = this.require(id)
    if (profile.isDemo && this.demo) this.demo.activeProfileId = (profile as DemoProfile).id
    else this.saveProfiles(this.profiles, id)
    this.active = id
  }

  create(input: ProfileCreateInput): HostProfile {
    const profile = validateProfile({ ...input, id: randomUUID(), schemaVersion: 1, isDemo: false })
    this.saveProfiles([...this.profiles, profile], profile.id)
    this.active = profile.id
    return profile
  }

  update(id: string, patch: ProfilePatch): HostProfile {
    const old = this.require(id)
    const profile = validateProfile({ ...old, ...patch, id, schemaVersion: 1, isDemo: old.isDemo ?? false })
    if (profile.isDemo && this.demo) {
      this.demo.profiles = this.demo.profiles.map(item => item.id === id ? profile as DemoProfile : item)
      return profile
    }
    this.saveProfiles(this.profiles.map(item => item.id === id ? profile : item), this.savedActive)
    if (old.ops.storedTokenRef !== profile.ops.storedTokenRef) this.pruneToken(old.ops.storedTokenRef)
    return profile
  }

  remove(id: string): void {
    const profile = this.get(id)
    if (!profile) return
    if (profile.isDemo) throw new Error('Demo profiles are managed by Demo Mode.')
    const remaining = this.profiles.filter(item => item.id !== id)
    this.saveProfiles(remaining, this.savedActive === id ? (remaining[0]?.id ?? null) : this.savedActive)
    if (this.active === id) this.active = this.savedActive ?? this.demo?.activeProfileId ?? null
    this.pruneToken(profile.ops.storedTokenRef)
  }

  importJson(raw: string): HostProfile {
    if (typeof raw !== 'string' || Buffer.byteLength(raw) > 1024 * 1024) throw new Error('Invalid profile import.')
    let value: unknown
    try { value = JSON.parse(raw) as unknown } catch { throw new Error('Invalid profile JSON.') }
    const { id, schemaVersion, isDemo, ...input } = validateProfile(value)
    return this.create(input)
  }

  exportSanitized(id: string): string {
    const original = this.require(id)
    const { isDemo, ...profile } = original
    const known = original.routes.flatMap(route => route.auth.kind === 'keyFile'
      ? [route.auth.keyPath, route.auth.passphraseNote ?? ''] : [])
    if (profile.ops.storedTokenRef) {
      known.push(profile.ops.storedTokenRef, this.readToken(profile.ops.storedTokenRef) ?? '')
    }
    if (profile.ops.tokenSource === 'stored-token') {
      profile.ops = {
        enabled: false, tokenSource: 'session-bootstrap', remoteHost: profile.ops.remoteHost, remotePort: profile.ops.remotePort,
        expectedHostId: profile.ops.expectedHostId,
      }
    } else {
      const { bootstrapCommand, ...ops } = profile.ops
      profile.ops = ops
    }
    profile.routes = profile.routes.map(route => route.mode === 'explicit' && route.auth.kind === 'keyFile'
      ? { ...route, auth: { kind: 'agent' } } : route)
    profile.panels = profile.panels.map(({ authHint, ...panel }) => ({
      ...panel, path: panel.path.split(/[?#]/, 1)[0],
    }))
    const redact = (value: unknown): unknown => {
      if (typeof value === 'string') return redactText(value, known.filter(secret => secret === value || secret.length >= 8))
      if (Array.isArray(value)) return value.map(redact)
      if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redact(item)]))
      return value
    }
    const clean: unknown = JSON.parse(JSON.stringify(redact(profile)))
    return JSON.stringify(validateProfile(clean), null, 2)
  }

  enterDemoMode(): DemoProfile {
    this.demo ??= createDemoState()
    this.active = this.demo.activeProfileId
    return this.get(this.active) as DemoProfile
  }

  resetDemo(): DemoProfile {
    this.demo = createDemoState()
    return this.enterDemoMode()
  }

  getSettings(): GlobalSettings { return this.settings }
  updateSettings(patch: Partial<GlobalSettings>): GlobalSettings {
    const next = { ...this.settings, ...validateSettings(patch) }
    atomicJson(this.settingsPath, next)
    this.settings = next
    return next
  }

  storeToken(profileId: string, token: string): void {
    if (!storageAvailable()) throw new Error('Secure credential storage is unavailable.')
    const target = this.require(profileId)
    if (target.isDemo || !/^[\x21-\x7e]{1,4096}$/.test(token)) throw new Error('Invalid bearer token.')
    mkdirSync(this.tokenDir, { recursive: true, mode: 0o700 })
    const ref = randomUUID()
    const file = join(this.tokenDir, ref + '.bin')
    try {
      writeFileSync(file, safeStorage.encryptString(token), { mode: 0o600, flag: 'wx', flush: true })
      const { bootstrapCommand, ...ops } = target.ops
      this.update(profileId, { ops: { ...ops, enabled: true, tokenSource: 'stored-token', storedTokenRef: ref } })
    } catch {
      rmSync(file, { force: true })
      throw new Error('Canto could not save the bearer token.')
    }
  }

  private pruneToken(ref: string | undefined): void {
    if (!ref || !isId(ref) || this.profiles.some(profile => profile.ops.storedTokenRef === ref)) return
    try { rmSync(join(this.tokenDir, ref + '.bin'), { force: true }) } catch { /* The encrypted file is still protected. */ }
  }

  readToken(ref: string): string | null {
    if (!isId(ref) || !storageAvailable()) return null
    try { return safeStorage.decryptString(readFileSync(join(this.tokenDir, ref + '.bin'))) }
    catch { return null }
  }
}
