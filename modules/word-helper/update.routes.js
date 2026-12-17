'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function registerWordHelperUpdateRoutes(app, { rootDir = path.resolve(__dirname, '..', '..') } = {}) {
  const desktopDir = path.join(rootDir, 'desktop-listener');
  const distDir = path.join(desktopDir, 'dist');
  const exePath = path.join(distDir, 'Manzouma-Word-Helper.exe');
  const pkgPath = path.join(desktopDir, 'package.json');

  let cachedMeta = null;

  function readHelperBinaryMeta() {
    if (!fs.existsSync(exePath)) return null;
    const stat = fs.statSync(exePath);
    let version = '1.0.0';
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg && pkg.version) version = String(pkg.version).trim();
    } catch (_) { /* ignore */ }

    if (cachedMeta && cachedMeta.mtimeMs === stat.mtimeMs && cachedMeta.size === stat.size && cachedMeta.version === version) {
      return cachedMeta;
    }

    const buf = fs.readFileSync(exePath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    cachedMeta = {
      version,
      sha256,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      filename: 'Manzouma-Word-Helper.exe',
      download_url: '/api/word-helper/download'
    };
    return cachedMeta;
  }

  app.get('/api/word-helper/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const meta = readHelperBinaryMeta();
    if (!meta) {
      return res.status(404).json({ error: 'ملف المساعد الذكي (Manzouma-Word-Helper.exe) غير مبني حالياً على السيرفر.' });
    }
    return res.json({
      version: meta.version,
      sha256: meta.sha256,
      size: meta.size,
      filename: meta.filename,
      download_url: meta.download_url
    });
  });

  app.get('/api/word-helper/download', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!fs.existsSync(exePath)) {
      return res.status(404).json({ error: 'ملف المساعد الذكي غير موجود على السيرفر.' });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', 'attachment; filename="Manzouma-Word-Helper.exe"');
    return res.sendFile(exePath);
  });
}

module.exports = {
  registerWordHelperUpdateRoutes
};
