'use strict';

const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');
const { EVENTS } = require('../../lib/event-bus');
const { logNonFatal } = require('../../lib/safe-log');

function registerMobileUploadRoutes(app, deps) {
  const {
    db,
    mobileUploadService,
    eventBus,
    requireAuth,
    resolveStudyMiddleware,
    requireEditableMedia,
    uploadStudyImages,
    isPdfUpload,
    savePdfDocument,
    saveStudyImage,
    ensureStudyFolder,
    listStudyImages,
    listStudyDocuments,
    broadcastEvent
  } = deps;

  // 1. Mint a fresh single-use QR upload token (invalidates any previous token for this study)
  app.post(
    '/api/studies/:id/qr-upload-token',
    requireAuth,
    resolveStudyMiddleware,
    requireEditableMedia,
    async (req, res) => {
      try {
        const study = req.studyRecord;
        const settings = await db.getCenterSettings().catch(() => ({}));
        const facilityName = settings.center_name_ar || settings.center_name_en || 'MedCore';
        const minted = mobileUploadService.createToken({
          studyId: study.id,
          patientName: study.full_name || '',
          facilityName,
          createdBy: req.user ? req.user.id : null
        });

        const { baseUrl, usesPublicBaseUrl } = mobileUploadService.resolveMobileUploadBaseUrl(req);
        const uploadUrl = `${baseUrl}/mobile-upload.html?token=${encodeURIComponent(minted.token)}`;
        const qrDataUrl = await QRCode.toDataURL(uploadUrl, {
          width: 280,
          margin: 2,
          color: { dark: '#0B1F3A', light: '#FFFFFF' }
        });

        res.status(201).json({
          token: minted.token,
          study_id: study.id,
          patient_name: study.full_name || '',
          upload_url: uploadUrl,
          qr_data_url: qrDataUrl,
          expires_at: minted.expiresAt,
          ttl_seconds: minted.ttlSeconds,
          uses_public_base_url: usesPublicBaseUrl
        });
      } catch (err) {
        logNonFatal('mobileUpload.createToken', err);
        res.status(500).json({ error: 'تعذر توليد رمز QR للرفع من الموبايل.' });
      }
    }
  );

  // 2. Explicitly revoke a token when the QR modal is closed
  app.delete(
    '/api/studies/:id/qr-upload-token/:token',
    requireAuth,
    resolveStudyMiddleware,
    (req, res) => {
      const revoked = mobileUploadService.revokeToken(req.params.token, req.studyRecord.id);
      res.json({ ok: true, revoked });
    }
  );

  // 3. Public token info for mobile-upload.html (exposes ONLY patient name & facility name)
  app.get('/api/mobile-upload/:token/info', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const check = mobileUploadService.peekToken(req.params.token);
    if (!check.valid) {
      return res.status(check.status).json({ error: check.message, reason: check.reason });
    }
    const remainingSec = Math.max(0, Math.round((check.entry.expiresAt - Date.now()) / 1000));
    return res.json({
      valid: true,
      patient_name: check.entry.patientName,
      facility_name: check.entry.facilityName,
      expires_at: new Date(check.entry.expiresAt).toISOString(),
      remaining_seconds: remainingSec
    });
  });

  // 4. Public single-use file upload endpoint authenticated strictly by the QR token
  app.post(
    '/api/mobile-upload/:token',
    (req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      const check = mobileUploadService.peekToken(req.params.token);
      if (!check.valid) {
        return res.status(check.status).json({ error: check.message, reason: check.reason });
      }
      req.mobileUploadTokenEntry = check.entry;
      return next();
    },
    (req, res, next) => {
      uploadStudyImages.array('images', 20)(req, res, (err) => {
        if (err) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(400).json({ error: 'حجم أحد الملفات يتجاوز الحد الأقصى المسموح به (25 ميجابايت).' });
          }
          if (err.code === 'LIMIT_FILE_COUNT') {
            return res.status(400).json({ error: 'الحد الأقصى للرفع في المرة الواحدة هو 20 ملفاً.' });
          }
          return res.status(400).json({ error: err.message || 'فشل رفع الملفات. تأكد من الصيغة والحجم.' });
        }
        return next();
      });
    },
    async (req, res) => {
      const incomingFiles = req.files || [];
      if (!incomingFiles.length) {
        return res.status(400).json({ error: 'لم يتم اختيار أي ملفات أو صور للرفع.' });
      }

      // Atomically consume the single-use token before writing files
      const consumed = mobileUploadService.consumeToken(req.params.token);
      if (!consumed.valid) {
        return res.status(consumed.status).json({ error: consumed.message, reason: consumed.reason });
      }

      const studyId = consumed.entry.studyId;
      const study = await db.get(
        `SELECT s.*, p.patient_code, p.full_name
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         WHERE s.id = ?`,
        [studyId]
      );
      if (!study || study.status === 'cancelled') {
        return res.status(404).json({ error: 'الحالة غير موجودة أو تم إلغاؤها.' });
      }

      const dirInfo = ensureStudyFolder(study.patient_id, study.id);
      if (!dirInfo || !dirInfo.fullPath) {
        return res.status(500).json({ error: 'تعذر تجهيز مجلد مرفقات الحالة.' });
      }
      const savedResults = [];
      let savedImageCount = 0;
      let savedDocCount = 0;

      try {
        for (const file of incomingFiles) {
          if (isPdfUpload(file)) {
            savedResults.push(savePdfDocument(file, dirInfo.fullPath));
            savedDocCount += 1;
          } else {
            savedResults.push(await saveStudyImage(file, dirInfo.fullPath));
            savedImageCount += 1;
          }
        }
      } catch (err) {
        logNonFatal('mobileUpload.saveFiles', err);
        for (const item of savedResults) {
          const cleanupPath = item.image_directory || path.resolve(dirInfo.fullPath, item.filename);
          if (cleanupPath.startsWith(dirInfo.fullPath + path.sep)) {
            try { fs.rmSync(cleanupPath, { recursive: true, force: true }); } catch (_) { /* ignore */ }
          }
        }
        return res.status(400).json({
          error: (err && err.message) || 'تعذر حفظ أحد الملفات المرفوعة. تأكد من صلاحية الملف.'
        });
      }

      const images = listStudyImages(study);
      const documents = listStudyDocuments(study);

      if (eventBus && typeof eventBus.safeEmit === 'function') {
        void eventBus.safeEmit(EVENTS.STUDY_UPDATED, {
          study,
          source: 'mobile_qr',
          added_count: savedResults.length
        });
      }
      if (typeof broadcastEvent === 'function') {
        broadcastEvent('study:images_updated', {
          study_id: study.id,
          accession_number: study.accession_number,
          full_name: study.full_name,
          image_count: images.length,
          document_count: documents.length,
          added_count: savedResults.length,
          source: 'mobile_qr',
          action: 'upload'
        });
      }

      return res.status(201).json({
        ok: true,
        message: 'تم إرسال الملفات بنجاح إلى ملف المريض. تم إغلاق الرابط لأسباب أمنية.',
        study_id: study.id,
        added_count: savedResults.length,
        added_image_count: savedImageCount,
        added_document_count: savedDocCount,
        image_count: images.length,
        document_count: documents.length
      });
    }
  );
}

module.exports = {
  registerMobileUploadRoutes
};
