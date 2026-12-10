import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const args = process.argv.slice(2);
let denylistPath = null;
let includeRelease = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--denylist' && args[i + 1]) {
    denylistPath = path.resolve(args[++i]);
  } else if (args[i] === '--include-release') {
    includeRelease = true;
  }
}

const builtinRules = [
  { id: 'PRIVATE_KEY_HEADER', re: /-----BEGIN (?:OPENSSH|RSA|EC|DSA|PGP) PRIVATE KEY-----/ },
  { id: 'LOCAL_USER_PATH_WIN', re: /C:\\Users\\(?!<your-user>|<你的用户名>|you|alice|example)[A-Za-z0-9_.-]+\\/i },
  { id: 'LOCAL_DRIVE_USERS', re: /[D-Z]:\\Users\\/i },
  { id: 'BEARER_SECRET_LITERAL', re: /Authorization:\s*Bearer\s+[A-Fa-f0-9]{32,}/ },
];

const externalRules = [];
if (denylistPath) {
  if (!fs.existsSync(denylistPath)) {
    console.error(`[audit-release] Denylist file not found: ${denylistPath}`);
    process.exit(2);
  }
  const lines = fs
    .readFileSync(denylistPath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  lines.forEach((literal, idx) => {
    externalRules.push({
      id: `EXT_DENY_${String(idx + 1).padStart(3, '0')}`,
      literal: literal.toLowerCase(),
      raw: literal,
    });
  });
}

const skipDirs = new Set(['node_modules', '.git', '.icon-ico']);
if (!includeRelease) skipDirs.add('release');

const textExt = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.yml', '.yaml', '.md', '.txt',
  '.py', '.sh', '.service', '.html', '.css', '.svg', '.example', '.conf', '.ini',
]);

const findings = [];
let filesScanned = 0;

function scanBuffer(relPath, buf, isBinary) {
  filesScanned++;
  const text = buf.toString('utf8');
  const lower = text.toLowerCase();

  for (const rule of builtinRules) {
    if (!isBinary && rule.re.test(text)) {
      findings.push({ file: relPath, rule: rule.id });
    }
  }
  for (const rule of externalRules) {
    if (lower.includes(rule.literal) || text.includes(rule.raw)) {
      findings.push({ file: relPath, rule: rule.id });
    }
  }
}

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).replace(/\\/g, '/');

    // Check filename itself against external denylist
    const relLower = rel.toLowerCase();
    for (const rule of externalRules) {
      if (relLower.includes(rule.literal) || rel.includes(rule.raw)) {
        findings.push({ file: rel, rule: `${rule.id}_PATH` });
      }
    }

    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      const size = fs.statSync(full).size;
      if (textExt.has(ext) || entry.name === 'LICENSE' || entry.name === '.gitignore') {
        if (size <= 5 * 1024 * 1024) {
          scanBuffer(rel, fs.readFileSync(full), false);
        }
      } else if (includeRelease && (ext === '.asar' || ext === '.exe') && size <= 160 * 1024 * 1024) {
        scanBuffer(rel, fs.readFileSync(full), true);
      }
    }
  }
}

walk(root);

if (findings.length > 0) {
  console.error(`[audit-release] FAILED: ${findings.length} finding(s) across ${filesScanned} scanned files:`);
  for (const f of findings) {
    console.error(`  - [${f.rule}] ${f.file}`);
  }
  process.exit(1);
}

console.log(
  `[audit-release] PASS: 0 findings across ${filesScanned} files` +
    (externalRules.length ? ` (${externalRules.length} external denylist rules checked)` : ''),
);
