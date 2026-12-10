import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = new URL('../', import.meta.url)
const require = createRequire(import.meta.url)
const original = require.extensions['.ts']
require.extensions['.ts'] = (module, filename) => {
  const source = readFileSync(filename, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  module._compile(outputText, filename)
}
const { createDemoState } = require('../src/shared/demoFixtures.ts')
const { evaluateGuardrails } = require('../src/shared/guardrails.ts')
const { validateProfile } = require('../src/electron/profileValidation.ts')
if (original) require.extensions['.ts'] = original
else delete require.extensions['.ts']

const readJson = pathname => JSON.parse(readFileSync(new URL(pathname, root), 'utf8'))
const forbiddenKeys = new Set(['keyPath', 'passphraseNote', 'storedTokenRef', 'token', 'password', 'credentialRef',
  'secret', 'apiKey', 'privateKey', 'authorization'])

function noSecrets(value) {
  if (Array.isArray(value)) return value.forEach(noSecrets)
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      assert(!forbiddenKeys.has(key), 'Credential field found in a synthetic profile.')
      noSecrets(child)
    }
  } else if (typeof value === 'string') {
    assert.doesNotMatch(value, /-----BEGIN .*PRIVATE KEY-----|\bBearer\s+\S+|https?:\/\/[^/\s]+@/i)
  }
}

test('the packaged profile validator uses the locked schema', () => {
  assert.deepEqual(readJson('src/electron/profile.schema.json'), readJson('contract/host-profile.schema.json'))
})

test('example and Demo profiles match the profile contract without credentials', () => {
  const examples = readdirSync(new URL('examples/', root)).filter(name => /^profile-.*\.json$/.test(name)).sort()
  assert.deepEqual(examples, ['profile-docker-systemd.json', 'profile-minimal-vps.json',
    'profile-panel-only.json', 'profile-resident-os.json'])
  const demos = createDemoState().profiles
  assert.equal(demos.length, 3)
  for (const profile of [...demos, ...examples.map(name => readJson('examples/' + name))]) {
    assert.deepEqual(validateProfile(profile), profile)
    noSecrets(profile)
  }
})

test('profile validation rejects malformed nested fields and duplicate IDs', () => {
  const profile = readJson('examples/profile-minimal-vps.json')
  assert.throws(() => validateProfile({ ...profile, accentColor: 'blue' }))
  assert.throws(() => validateProfile({ ...profile, routes: [...profile.routes, ...profile.routes] }))
  assert.throws(() => validateProfile({ ...profile, ops: { enabled: true, tokenSource: 'stored-token' } }))
  assert.throws(() => validateProfile({ ...profile, routes: [{ ...profile.routes[0], auth: { kind: 'keyFile' } }] }))
  assert.throws(() => validateProfile({ ...profile, reminders: [{ id: 'example', label: 'Example', enabled: true,
    timeHHMM: '09:00', timezone: 'Invalid/Zone', daysOfWeek: [1], message: 'Example reminder' }] }))
})

const rule = (kind, fields = {}) => ({
  id: kind, name: kind, kind, enabled: true, scope: 'all', message: 'Synthetic rule.', ...fields,
})

test('substring, Unicode regex and Unicode code point limits respect scope', () => {
  const rules = [
    rule('forbidden-substring', { pattern: 'RESTRICTED', scope: 'documents' }),
    rule('regex-block', { pattern: '\\p{Number}{3}', scope: 'messaging' }),
    rule('max-length', { maxLength: 2, scope: 'actions' }),
  ]
  assert.equal(evaluateGuardrails(rules, 'documents', 'restricted').blockedBy[0].kind, 'forbidden-substring')
  assert.equal(evaluateGuardrails(rules, 'messaging', '123').blockedBy[0].kind, 'regex-block')
  assert.equal(evaluateGuardrails(rules, 'actions', 'a\u{1f680}').passed, true)
  assert.equal(evaluateGuardrails(rules, 'actions', 'a\u{1f680}b').blockedBy[0].kind, 'max-length')
  assert.equal(evaluateGuardrails([rule('forbidden-substring', { enabled: false, pattern: 'any' })], 'documents', 'any').passed, true)
  assert.equal(evaluateGuardrails([rule('forbidden-substring', { caseSensitive: true, pattern: 'ANY' })], 'documents', 'any').passed, true)
})

test('approval is reported separately and an invalid regex blocks its scope', () => {
  const approval = rule('require-approval', { pattern: 'shutdown' })
  const invalid = rule('regex-block', { pattern: '[', scope: 'actions' })
  const result = evaluateGuardrails([approval, invalid], 'actions', 'SHUTDOWN')
  assert.equal(result.passed, false)
  assert.equal(result.approvalsRequired[0].kind, 'require-approval')
  assert.equal(result.blockedBy[0].reason, 'invalid-regex')
  assert.equal(evaluateGuardrails([approval, invalid], 'documents', 'example').passed, true)
  assert.equal(evaluateGuardrails([rule('require-approval')], 'messaging', '').passed, false)
})

test('Python daemon compiles and serves the v1 smoke workflow', t => {
  const candidates = [['python3'], ['python'], ['py', '-3']]
  for (const [command, ...args] of candidates) {
    const probe = spawnSync(command, [...args, '-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'], { timeout: 5000 })
    if (probe.status !== 0) continue
    const smoke = spawnSync(command, [...args, '-B', 'tests/daemon-smoke.py'], {
      cwd: fileURLToPath(root), encoding: 'utf8', timeout: 30000,
    })
    assert.equal(smoke.error, undefined)
    assert.equal(smoke.status, 0, smoke.stdout + smoke.stderr)
    return
  }
  t.skip('Python 3.10+ is unavailable.')
})
