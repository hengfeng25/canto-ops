const fs = require('node:fs');
const path = require('node:path');
const ResEdit = require('resedit');

function parseVersionTuple(versionStr) {
  const parts = String(versionStr || '1.0.0')
    .split('-')[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  return [parts[0] || 1, parts[1] || 0, parts[2] || 0, 0];
}

function stampExecutable(exePath, icoPath, pkg) {
  if (!fs.existsSync(exePath)) {
    throw new Error(`Executable not found for PE icon stamping: ${exePath}`);
  }
  if (!fs.existsSync(icoPath)) {
    throw new Error(`Icon file not found: ${icoPath}`);
  }

  const exeData = fs.readFileSync(exePath);
  const exe = ResEdit.NtExecutable.from(exeData, { ignoreCert: true });
  const res = ResEdit.NtExecutableResource.from(exe);

  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
  const existingGroups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
  const groupId = existingGroups.length > 0 ? existingGroups[0].id : 1;
  const groupLang = existingGroups.length > 0 ? existingGroups[0].lang : 1033;

  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    groupId,
    groupLang,
    iconFile.icons.map((item) => item.data),
  );

  const viList = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  if (viList.length > 0) {
    const vi = viList[0];
    const [maj, min, patch, build] = parseVersionTuple(pkg.version);
    vi.setFileVersion(maj, min, patch, build, 1033);
    vi.setProductVersion(maj, min, patch, build, 1033);
    vi.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        FileDescription: 'Canto — Open-Source Remote Ops Control Center',
        ProductName: 'Canto',
        CompanyName: 'Canto Contributors',
        OriginalFilename: path.basename(exePath),
        InternalName: 'canto-ops',
        LegalCopyright: 'Copyright (c) 2026 Canto Contributors (MIT)',
      },
    );
    vi.outputToResourceEntries(res.entries);
  }

  res.outputResource(exe);
  const outBuf = Buffer.from(exe.generate());
  fs.writeFileSync(exePath, outBuf);
  console.log(`[stamp-win-icon] Stamped ${iconFile.icons.length} icon frames & VersionInfo into ${exePath}`);
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const projectDir = context.packager.projectDir;
  const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8'));
  const exeName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, exeName);
  const icoPath = path.join(projectDir, 'build', 'canto.ico');
  stampExecutable(exePath, icoPath, pkg);
};

module.exports.stampExecutable = stampExecutable;
