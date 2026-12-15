'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { logNonFatal } = require('./safe-log');

const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);

function createPacsFolderWatcher({
  db,
  uploadsDir,
  broadcastEvent = null,
  logger = console
}) {
  let activeDir = '';
  let watcher = null;
  let intervalId = null;
  let scanning = false;
  const inFlightFiles = new Set();

  async function findTargetStudy(filePath, rootDir) {
    const rel = path.relative(rootDir, filePath);
    const parts = rel.split(path.sep).filter(Boolean);
    const base = path.basename(filePath, path.extname(filePath));
    const candidates = [];
    if (parts.length > 1) candidates.push(parts[0]);
    const token = base.split(/[_\-\s]+/)[0];
    if (token) candidates.push(token);

    for (const key of candidates) {
      const cleanKey = String(key || '').trim();
      if (!cleanKey) continue;
      const byAcc = await db.get(
        `SELECT s.id, s.patient_id, p.patient_code
         FROM studies s INNER JOIN patients p ON p.id = s.patient_id
         WHERE s.accession_number = ? AND s.status != 'cancelled'
         ORDER BY s.id DESC LIMIT 1`,
        [cleanKey]
      );
      if (byAcc) return byAcc;

      const byCode = await db.get(
        `SELECT s.id, s.patient_id, p.patient_code
         FROM studies s INNER JOIN patients p ON p.id = s.patient_id
         WHERE p.patient_code = ? AND s.status != 'cancelled'
         ORDER BY s.id DESC LIMIT 1`,
        [cleanKey]
      );
      if (byCode) return byCode;
    }
    return null;
  }

  async function importFile(filePath, rootDir) {
    if (inFlightFiles.has(filePath)) return false;
    inFlightFiles.add(filePath);
    try {
      const ext = path.extname(filePath).toLowerCase();
      if (!ALLOWED_EXTS.has(ext)) return false;

      const stat = await fsp.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile() || stat.size <= 0) return false;

      const study = await findTargetStudy(filePath, rootDir);
      if (!study) return false;

      const studyFolder = path.join(uploadsDir, `patient_${study.patient_id}_study_${study.id}`);
      await fsp.mkdir(studyFolder, { recursive: true });
      const safeName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
      const destPath = path.join(studyFolder, safeName);
      await fsp.copyFile(filePath, destPath);
      const destStat = await fsp.stat(destPath);

      const relUrl = `/uploads/patient_${study.patient_id}_study_${study.id}/${safeName}`;
      await db.run(
        `INSERT INTO study_images (study_id, file_path, original_name, mime_type, file_size)
         VALUES (?, ?, ?, ?, ?)`,
        [
          study.id,
          relUrl,
          path.basename(filePath),
          ext === '.pdf' ? 'application/pdf' : `image/${ext === '.jpg' ? 'jpeg' : ext.slice(1)}`,
          destStat.size
        ]
      );
      await db.run(
        `UPDATE studies SET images_ready = 1, pacs_status = 'Images Ready', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [study.id]
      );

      const importedDir = path.join(rootDir, '_imported');
      await fsp.mkdir(importedDir, { recursive: true });
      await fsp.rename(filePath, path.join(importedDir, `${Date.now()}_${path.basename(filePath)}`)).catch(async () => {
        await fsp.unlink(filePath).catch((unlinkErr) => {
          logger.warn('[PACS Folder Watcher] Failed to remove imported source file:', unlinkErr.message);
        });
      });

      if (typeof broadcastEvent === 'function') {
        broadcastEvent('study:updated', { study_id: study.id, images_ready: true });
      }
      logger.log(`[PACS Folder Watcher] Imported ${path.basename(filePath)} into study #${study.id}`);
      return true;
    } finally {
      inFlightFiles.delete(filePath);
    }
  }

  async function scanOnce() {
    if (!activeDir || scanning) return;
    if (!fs.existsSync(activeDir)) return;
    scanning = true;
    try {
      const entries = await fsp.readdir(activeDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name === '_imported' || entry.name.startsWith('.')) continue;
        const full = path.join(activeDir, entry.name);
        if (entry.isFile()) {
          await importFile(full, activeDir).catch((err) => {
            logger.warn('[PACS Folder Watcher] Import warning:', err.message);
          });
        } else if (entry.isDirectory()) {
          const subEntries = await fsp.readdir(full, { withFileTypes: true }).catch(() => []);
          for (const sub of subEntries) {
            if (sub.isFile() && !sub.name.startsWith('.')) {
              await importFile(path.join(full, sub.name), activeDir).catch((err) => {
                logger.warn('[PACS Folder Watcher] Import warning:', err.message);
              });
            }
          }
        }
      }
    } finally {
      scanning = false;
    }
  }

  function stop() {
    if (watcher) {
      try { watcher.close(); } catch (err) { logNonFatal('pacsFolderWatcher.close', err); }
      watcher = null;
    }
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  function configure(dirPath) {
    const nextDir = String(dirPath || '').trim();
    if (nextDir === activeDir && (watcher || !nextDir)) return;
    stop();
    activeDir = nextDir;
    if (!activeDir) return;
    try {
      fs.mkdirSync(activeDir, { recursive: true });
      watcher = fs.watch(activeDir, { recursive: false }, () => {
        setTimeout(() => { void scanOnce(); }, 600);
      });
      intervalId = setInterval(() => { void scanOnce(); }, 10000);
      if (typeof intervalId.unref === 'function') intervalId.unref();
      void scanOnce();
    } catch (err) {
      logger.warn('[PACS Folder Watcher] Unable to watch directory:', err.message);
    }
  }

  return {
    configure,
    scanOnce,
    stop,
    getActiveDir: () => activeDir
  };
}

module.exports = { createPacsFolderWatcher };
