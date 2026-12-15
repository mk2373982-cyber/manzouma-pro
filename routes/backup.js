'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const multer = require('multer');

module.exports = function registerBackupRoutes(app, {
  db,
  requireRoles,
  getEffectiveFeatureToggles,
  ensureDailyAutoBackup,
  getTodayDateString,
  listStoredAutoBackups,
  AUTO_BACKUP_RETENTION_DAYS,
  getAutoBackupDir,
  createBackupSnapshot,
  stageFullBackup,
  fullBackup,
  beginMaintenance,
  endMaintenance,
  executeFullRestore
}) {
  app.get('/api/admin/backups', requireRoles('admin'), async (_req, res) => {
    try {
      const toggles = await getEffectiveFeatureToggles();
      if (toggles.enable_daily_auto_backup) {
        await ensureDailyAutoBackup({ force: false }).catch((err) => console.warn('Lazy daily auto-backup warning:', err.message));
      }
      const today = getTodayDateString();
      const backups = listStoredAutoBackups();
      const hasTodayAuto = backups.some((b) => b.filename === `radiology-auto-${today}.db` || b.filename.startsWith(`radiology-manual-${today}`));
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        auto_backup_enabled: Boolean(toggles.enable_daily_auto_backup),
        retention_days: AUTO_BACKUP_RETENTION_DAYS,
        today,
        has_today_backup: hasTodayAuto,
        backups
      });
    } catch (err) {
      console.error('GET /api/admin/backups error:', err);
      res.status(500).json({ error: 'تعذر قراءة سجل النسخ الاحتياطية.' });
    }
  });

  app.post('/api/admin/backups/run-now', requireRoles('admin'), async (req, res) => {
    try {
      const snap = await ensureDailyAutoBackup({ force: true });
      await db.createAuditLog({
        study_id: null,
        action_type: 'edit',
        old_values: '{}',
        new_values: JSON.stringify(snap),
        reason: 'manual_sqlite_backup_snapshot',
        changed_by: req.user.id,
        approved_by: req.user.id
      });
      res.status(201).json({
        ...snap,
        backups: listStoredAutoBackups(),
        message: `تم حفظ نسخة احتياطية فورية لقاعدة البيانات (${snap.filename}).`
      });
    } catch (err) {
      console.error('POST /api/admin/backups/run-now error:', err);
      res.status(500).json({ error: 'تعذر إنشاء النسخة الاحتياطية الفورية.' });
    }
  });

  app.get('/api/admin/backups/:filename', requireRoles('admin'), (req, res) => {
    const safeName = path.basename(String(req.params.filename || ''));
    if (!/^radiology-(?:auto|manual)-\d{4}-\d{2}-\d{2}(?:-\d{6})?\.db$/.test(safeName)) {
      return res.status(400).json({ error: 'اسم ملف النسخة الاحتياطية غير صالح.' });
    }
    const fullPath = path.join(getAutoBackupDir(), safeName);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: 'ملف النسخة الاحتياطية غير موجود.' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.download(fullPath, safeName);
  });

  app.get('/api/backup', requireRoles('admin'), async (req, res) => {
    let snapshot;
    try {
      snapshot = await createBackupSnapshot();
      if (res.destroyed) return snapshot.cleanup();
      const filename = `radiology-backup-${getTodayDateString()}.db`;
      res.setHeader('Cache-Control', 'no-store');
      res.download(snapshot.filePath, filename, (err) => {
        snapshot.cleanup();
        if (err && !res.headersSent) {
          console.error('Backup download error:', err);
          res.status(500).json({ error: 'تعذر تحميل النسخة الاحتياطية.' });
        }
      });
    } catch (err) {
      snapshot?.cleanup();
      console.error('GET /api/backup error:', err);
      res.status(500).json({ error: 'حدث خطأ أثناء تجهيز النسخة الاحتياطية.' });
    }
  });

  app.get('/api/backup/full', requireRoles('admin'), async (req, res) => {
    let stage;
    let locked = false;
    try {
      await beginMaintenance(req);
      locked = true;
      stage = await stageFullBackup();
      endMaintenance();
      locked = false;
      if (res.destroyed) return;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="ris-full-backup-${getTodayDateString()}.zip"`);
      res.setHeader('Cache-Control', 'no-store');
      await fullBackup.writeArchive(stage, res);
    } catch (err) {
      console.error('Full backup error:', err);
      if (!res.headersSent && !res.destroyed) res.status(err.status || 500).json({ error: err.status ? err.message : 'تعذر إنشاء النسخة الاحتياطية الشاملة.' });
      else if (!res.destroyed) res.destroy();
    } finally {
      if (locked) endMaintenance();
      if (stage) await stage.cleanup().catch((err) => console.warn('Backup cleanup failed:', err.message));
    }
  });

  const fullRestoreUpload = multer({
    storage: multer.diskStorage({
      destination: (req, _file, cb) => {
        try { req.restoreUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ris-upload-')); cb(null, req.restoreUploadDir); }
        catch (err) { cb(err); }
      },
      filename: (_req, _file, cb) => cb(null, 'archive.zip')
    }),
    limits: { fileSize: 24 * 1024 ** 3, files: 1, fields: 0 }
  }).single('backup');

  app.post('/api/restore/full', requireRoles('admin'), (req, res, next) => {
    fullRestoreUpload(req, res, (err) => {
      if (err || !req.file) {
        if (req.restoreUploadDir) fs.rmSync(req.restoreUploadDir, { recursive: true, force: true });
        return res.status(400).json({ error: 'تعذر رفع النسخة الشاملة (ZIP حتى 24 جيجابايت).' });
      }
      next();
    });
  }, (req, res) => executeFullRestore(req, res, req.file.path));

  app.post('/api/restore', requireRoles('admin'), (_req, res) => {
    res.status(410).json({ error: 'استعادة قاعدة البيانات وحدها معطلة؛ استخدم الاستعادة الشاملة بصيغة ZIP.' });
  });
};
