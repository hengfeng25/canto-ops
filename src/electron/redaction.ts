const secretKey = /(?:token(?:ref|value)?$|password|passphrase|secret|credential|private.?key|key.?path|api.?key|authorization|cookie)/i

export function redactText(value: string, known: readonly string[] = []): string {
  let text = value
  for (const secret of known) {
    if (secret) text = text.split(secret).join('[redacted]')
  }
  return text
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/gi, '[redacted]')
    .replace(/\bBearer[ \t]+[^\s"',;]+/gi, 'Bearer [redacted]')
    .replace(/(\bhttps?:\/\/)[^/?#\s@]+@/gi, '$1')
    .replace(/((?:["']?[\w.-]*(?:token|password|passphrase|secret|credential|api[_-]?key|authorization|cookie)[\w.-]*["']?)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s&,;#]+)/gi, '$1[redacted]')
}

export function redactPayload(value: unknown, known: readonly string[]): unknown {
  if (typeof value === 'string') return redactText(value, known)
  if (Array.isArray(value)) return value.map(item => redactPayload(item, known))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !secretKey.test(key))
      .map(([key, item]) => [key, redactPayload(item, known)]))
  }
  return value
}
