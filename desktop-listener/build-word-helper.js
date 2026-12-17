#!/usr/bin/env node
'use strict';

/**
 * Builds the standalone Windows x64 executable `dist/Manzouma-Word-Helper.exe`
 * bundling `listener.js`, `com-bridge.js`, and the Node.js runtime via `@yao-pkg/pkg`
 * so doctor workstations never need Node.js installed or any CLI commands.
 *
 * Flags:
 *   --verify-only : Validates entrypoints, package config, silent launcher,
 *                   and Inno Setup script without downloading remote base binaries.
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = __dirname;
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TARGET = process.env.MANZOUMA_PKG_TARGET || 'net4-win-anycpu';
const NATIVE_CS_SRC = path.join(ROOT_DIR, 'native', 'ManzoumaWordHelper.cs');
const OUTPUT_EXE = path.join(DIST_DIR, 'Manzouma-Word-Helper.exe');
const SILENT_VBS_SRC = path.join(ROOT_DIR, 'installer', 'launch-helper-silent.vbs');
const SILENT_VBS_DEST = path.join(DIST_DIR, 'launch-helper-silent.vbs');
const INNO_SCRIPT = path.join(ROOT_DIR, 'installer', 'setup.iss');

function validateSourceArtifacts() {
  const pkgJsonPath = path.join(ROOT_DIR, 'package.json');
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));

  const requiredFiles = [
    NATIVE_CS_SRC,
    SILENT_VBS_SRC,
    INNO_SCRIPT
  ];
  for (const file of requiredFiles) {
    if (!fs.existsSync(file)) {
      throw new Error(`Missing required build file: ${file}`);
    }
  }

  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.copyFileSync(SILENT_VBS_SRC, SILENT_VBS_DEST);

  return {
    ok: true,
    version: pkgJson.version,
    target: TARGET,
    outputExe: OUTPUT_EXE,
    silentLauncher: SILENT_VBS_DEST,
    innoSetupScript: INNO_SCRIPT
  };
}

async function main() {
  const verifyOnly = process.argv.includes('--verify-only');
  const meta = validateSourceArtifacts();

  if (verifyOnly) {
    process.stdout.write(`${JSON.stringify({ mode: 'verify-only', ...meta })}\n`);
    return;
  }

  if (process.platform === 'win32' && !process.env.MANZOUMA_PKG_TARGET) {
    const { execFileSync } = require('child_process');
    const crypto = require('crypto');
    const cscCandidates = [
      path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
      path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
    ];
    const cscExe = cscCandidates.find((p) => fs.existsSync(p));
    if (!cscExe) {
      throw new Error('Could not find .NET Framework v4.0 csc.exe to build native Win7+ Word Helper.');
    }
    const verStr = String(meta.version || '1.0.0').replace(/[^0-9.]/g, '') || '1.0.0';
    const verParts = verStr.split('.').map((n) => parseInt(n, 10) || 0);
    while (verParts.length < 4) verParts.push(0);
    const asmVer = verParts.slice(0, 4).join('.');
    const buildInfoCs = path.join(DIST_DIR, '.BuildInfo.generated.cs');
    fs.writeFileSync(
      buildInfoCs,
      `using System.Reflection;\n` +
      `[assembly: AssemblyVersion("${asmVer}")]\n` +
      `[assembly: AssemblyFileVersion("${asmVer}")]\n` +
      `namespace ManzoumaWordHelper { public static class BuildInfo { public const string Version = "${verStr}"; } }\n`,
      'utf8'
    );
    console.log(`[Build] Compiling native Win7+ Manzouma-Word-Helper.exe v${verStr} via ${cscExe}...`);
    try {
      execFileSync(cscExe, [
        '/nologo',
        '/optimize+',
        '/target:winexe',
        '/platform:anycpu',
        `/out:${OUTPUT_EXE}`,
        '/r:System.dll,System.Core.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll,Microsoft.CSharp.dll',
        NATIVE_CS_SRC,
        buildInfoCs
      ], { stdio: 'inherit' });
    } finally {
      try { fs.unlinkSync(buildInfoCs); } catch (_) { /* ignore */ }
    }
    if (fs.existsSync(OUTPUT_EXE)) {
      const exeBuf = fs.readFileSync(OUTPUT_EXE);
      const sha256 = crypto.createHash('sha256').update(exeBuf).digest('hex');
      fs.writeFileSync(
        path.join(DIST_DIR, 'version.json'),
        JSON.stringify({
          version: verStr,
          sha256,
          size: exeBuf.length,
          filename: 'Manzouma-Word-Helper.exe',
          built_at: new Date().toISOString()
        }, null, 2),
        'utf8'
      );
    }
  } else {
    let pkgExec = null;
    try {
      ({ exec: pkgExec } = require('@yao-pkg/pkg'));
    } catch {
      try {
        ({ exec: pkgExec } = require('pkg'));
      } catch {
        throw new Error(
          'Bundler "@yao-pkg/pkg" is not installed. Run "npm --prefix desktop-listener install" first.'
        );
      }
    }

    console.log(`[Build] Packaging Manzouma-Word-Helper.exe for ${TARGET}...`);
    await pkgExec([
      ROOT_DIR,
      '--targets',
      TARGET,
      '--output',
      OUTPUT_EXE
    ]);
  }

  if (!fs.existsSync(OUTPUT_EXE)) {
    throw new Error(`Expected output executable was not created at ${OUTPUT_EXE}`);
  }
  const sizeMb = (fs.statSync(OUTPUT_EXE).size / (1024 * 1024)).toFixed(2);
  console.log(`[Build] Ready: ${OUTPUT_EXE} (${sizeMb} MB)`);
  console.log(`[Build] Next step (Windows Inno Setup): iscc "${INNO_SCRIPT}" -> dist/Manzouma-Word-Setup.exe`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[Build] Failed:', err.message || err);
    process.exitCode = 1;
  });
}

module.exports = {
  TARGET,
  OUTPUT_EXE,
  INNO_SCRIPT,
  validateSourceArtifacts
};
