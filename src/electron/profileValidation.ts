import { isIP } from 'node:net'
import schema from './profile.schema.json'
import type { HostProfile, OpsConfig, SshRoute } from '../shared/types'

interface SchemaObject {
  $ref?: string
  type?: 'string' | 'integer' | 'boolean' | 'array' | 'object'
  const?: unknown
  enum?: readonly unknown[]
  required?: readonly string[]
  dependentRequired?: Record<string, readonly string[]>
  properties?: Record<string, Schema>
  additionalProperties?: boolean
  items?: Schema
  allOf?: readonly Schema[]
  anyOf?: readonly Schema[]
  if?: Schema
  then?: Schema
  else?: Schema
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  maxItems?: number
  uniqueItems?: boolean
  pattern?: string
  format?: string
}

type Schema = boolean | SchemaObject
const definitions = schema.$defs as Record<string, Schema>

export const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
export const isId = (value: unknown): value is string => matches(definitions.Id, value)
export const isPort = (value: unknown): value is number => matches(definitions.Port, value)

function formatMatches(format: string, input: string): boolean {
  if (format === 'ipv4') return isIP(input) === 4
  if (format === 'ipv6') return isIP(input) === 6
  if (format !== 'uri') return false
  try { return Boolean(new URL(input).hostname) } catch { return false }
}

function matches(rule: Schema, value: unknown): boolean {
  if (typeof rule === 'boolean') return rule
  if (rule.$ref) return matches(definitions[rule.$ref.slice('#/$defs/'.length)], value)
  if (rule.enum && !rule.enum.includes(value)) return false
  if ('const' in rule && value !== rule.const) return false
  if (rule.type === 'string' && typeof value !== 'string') return false
  if (rule.type === 'boolean' && typeof value !== 'boolean') return false
  if (rule.type === 'integer' && !Number.isInteger(value)) return false
  if (rule.type === 'array' && !Array.isArray(value)) return false
  if (rule.type === 'object' && !isObject(value)) return false
  if (typeof value === 'string') {
    if (rule.minLength !== undefined && [...value].length < rule.minLength) return false
    if (rule.maxLength !== undefined && [...value].length > rule.maxLength) return false
    if (rule.pattern && !new RegExp(rule.pattern, 'u').test(value)) return false
    if (rule.format && !formatMatches(rule.format, value)) return false
  }
  if (typeof value === 'number') {
    if (rule.minimum !== undefined && value < rule.minimum) return false
    if (rule.maximum !== undefined && value > rule.maximum) return false
  }
  if (Array.isArray(value)) {
    if (rule.items !== undefined && !value.every(item => matches(rule.items!, item))) return false
    if (rule.maxItems !== undefined && value.length > rule.maxItems) return false
    if (rule.uniqueItems && new Set(value).size !== value.length) return false
  }
  if (isObject(value)) {
    if (rule.required?.some(key => !Object.hasOwn(value, key))) return false
    for (const [key, requirements] of Object.entries(rule.dependentRequired ?? {})) {
      if (Object.hasOwn(value, key) && requirements.some(dep => !Object.hasOwn(value, dep))) return false
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(rule.properties ?? {}, key)) {
        if (!matches(rule.properties![key], item)) return false
      } else if (rule.additionalProperties === false) return false
    }
  }
  if (rule.allOf?.some(part => !matches(part, value))) return false
  if (rule.anyOf && !rule.anyOf.some(part => matches(part, value))) return false
  if (rule.if) {
    const branch = matches(rule.if, value) ? rule.then : rule.else
    if (branch !== undefined && !matches(branch, value)) return false
  }
  return true
}

function uniqueIds(items: ReadonlyArray<{ id: string }>): boolean {
  return new Set(items.map(item => item.id)).size === items.length
}

export function validateProfile(value: unknown): HostProfile {
  if (!matches(schema as SchemaObject, value)) throw new Error('Invalid host profile.')
  const profile = value as HostProfile
  if (![profile.routes, profile.panels, profile.guardrails, profile.reminders].every(uniqueIds)) {
    throw new Error('Profile collection IDs must be unique.')
  }
  for (const reminder of profile.reminders) {
    try { new Intl.DateTimeFormat('en', { timeZone: reminder.timezone }) }
    catch { throw new Error('Invalid reminder time zone.') }
  }
  for (const panel of profile.panels) {
    if (panel.kind === 'https-direct' && panel.approvedOrigin && new URL(panel.directUrl).origin !== panel.approvedOrigin) {
      throw new Error('Panel URL must match its approved origin.')
    }
  }
  return profile
}

export function validateRoute(value: unknown): SshRoute {
  if (!matches(definitions.SshRoute, value)) throw new Error('Invalid SSH route.')
  return value as SshRoute
}

export function validateOps(value: unknown): OpsConfig {
  if (!matches(definitions.OpsConfig, value)) throw new Error('Invalid Ops configuration.')
  return value as OpsConfig
}
