import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as ResEdit from 'resedit';

const root = process.cwd();
const icoPath = path.join(root, 'build', 'canto.ico');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function sha256(buf) {
  return crypto.createHash('sha256').update(Buffer.from(buf)).digest('hex');
}

function iconBytes(item) {
  if (item instanceof Uint8Array || ArrayBuffer.isView(item) || item instanceof ArrayBuffer) {
    return Buffer.from(item);
  }
  if (typeof item.generate === 'function') {
    return Buffer.from(item.generate());
  }
  if (item.bin) {
    return Buffer.from(item.bin);
  }
  throw new Error('Unsupported icon data shape');
}

function getExpectedHashes() {
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
  return iconFile.icons.map((i) => ({
    width: i.width || 256,
    height: i.height || 256,
    sha256: sha256(iconBytes(i.data)),
  }));
}

function verifyExe(exePath, expected) {
  if (!fs.existsSync(exePath)) {
    throw new Error(`Missing executable: ${exePath}`);
  }
  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  if (groups.length === 0) {
    throw new Error(`No icon group found in ${exePath}`);
  }
  const primary = groups[0];
  const iconEntries = new Map();
  for (const entry of res.entries) {
    if (entry.type === 3) {
      iconEntries.set(entry.id, Buffer.from(entry.bin));
    }
  }
  const actualHashes = new Set();
  for (const item of primary.icons) {
    const bin = iconEntries.get(item.iconID);
    if (bin) actualHashes.add(sha256(bin));
  }

  let matched = 0;
  for (const exp of expected) {
    if (actualHashes.has(exp.sha256)) matched++;
  }
  if (matched < expected.length) {
    throw new Error(
      `Icon mismatch in ${path.basename(exePath)}: matched ${matched}/${expected.length} frames (groupId=${primary.id}, frames=${primary.icons.length})`,
    );
  }
  console.log(`[verify-pe-icons] PASS ${path.basename(exePath)} (${matched}/${expected.length} frames match build/canto.ico)`);
}

const expected = getExpectedHashes();
const unpackedExe = path.join(root, 'release', 'win-unpacked', 'Canto.exe');
const portableExe = path.join(root, 'release', `canto-ops-portable-${pkg.version}.exe`);

verifyExe(unpackedExe, expected);
if (fs.existsSync(portableExe)) {
  verifyExe(portableExe, expected);
} else {
  console.log(`[verify-pe-icons] Portable binary not built yet, skipped: ${portableExe}`);
}
