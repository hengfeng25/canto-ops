import type { GuardrailRule, GuardrailTarget, Id } from './types'

export interface GuardrailViolation {
  ruleId: Id
  name: string
  kind: GuardrailRule['kind']
  message: string
  reason: 'matched' | 'invalid-regex'
}

export interface GuardrailEvaluation {
  /** True when execution can proceed without a block or an outstanding approval. */
  passed: boolean
  blockedBy: GuardrailViolation[]
  approvalsRequired: GuardrailViolation[]
}

function contains(text: string, pattern: string, caseSensitive = false): boolean {
  return caseSensitive ? text.includes(pattern) : text.toLowerCase().includes(pattern.toLowerCase())
}

function exceedsLength(text: string, maximum: number): boolean {
  // Match JSON Schema's Unicode code point count without allocating an array for the input.
  let length = 0
  for (const _ of text) {
    if (++length > maximum) return true
  }
  return false
}

function matchRule(rule: GuardrailRule, text: string): GuardrailViolation['reason'] | undefined {
  switch (rule.kind) {
    case 'forbidden-substring':
      return contains(text, rule.pattern, rule.caseSensitive) ? 'matched' : undefined
    case 'regex-block':
      try {
        const expression = new RegExp(rule.pattern, rule.caseSensitive ? 'u' : 'iu')
        return expression.test(text) ? 'matched' : undefined
      } catch (error) {
        if (error instanceof SyntaxError) return 'invalid-regex'
        throw error
      }
    case 'max-length':
      return exceedsLength(text, rule.maxLength) ? 'matched' : undefined
    case 'require-approval':
      return rule.pattern === undefined || contains(text, rule.pattern, rule.caseSensitive) ? 'matched' : undefined
  }
}

export function evaluateGuardrails(
  rules: readonly GuardrailRule[],
  scope: GuardrailTarget,
  text: string,
): GuardrailEvaluation {
  const blockedBy: GuardrailViolation[] = []
  const approvalsRequired: GuardrailViolation[] = []

  for (const rule of rules) {
    if (!rule.enabled || (rule.scope !== 'all' && rule.scope !== scope)) continue

    const reason = matchRule(rule, text)
    if (reason === undefined) continue

    const violation: GuardrailViolation = {
      ruleId: rule.id,
      name: rule.name,
      kind: rule.kind,
      message: rule.message,
      reason,
    }
    if (rule.kind === 'require-approval') {
      approvalsRequired.push(violation)
    } else {
      blockedBy.push(violation)
    }
  }

  return { passed: blockedBy.length === 0 && approvalsRequired.length === 0, blockedBy, approvalsRequired }
}
