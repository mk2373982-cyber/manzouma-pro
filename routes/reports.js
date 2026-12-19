'use strict';

const fs = require('fs');
const express = require('express');
const multer = require('multer');
const { evaluateClinicalGuard } = require('../lib/clinical-guard');
const { eventBus: defaultEventBus, EVENTS } = require('../lib/event-bus');

module.exports = function registerReportRoutes(app, deps) {
  const {
    db,
    requireAuth,
    requireRoles,
    studyMutationLock,
    resolveStudyMiddleware,
    authenticateWordLaunchOrSession,
    cleanText,
    parsePositiveId,
    sanitizeHtml,
    sanitizeClinicalDataJson,
    attachStudyFolderMeta,
    broadcastEvent,
    financeError,
    financeFail,
    assertReportAuthor,
    assertUnpaidDeliveryAllowed,
    reportDocuments,
    getApprovedPdfPath,
    getDraftPdfPath,
    getComprehensivePdfPath,
    logStudyTransition,
    logRejectedTransition,
    resolveReportSignature,
    checkStudyTransition,
    stripHtmlToPlainText,
    reportStudy,
    parseClinicalDataJson,
    reviewedReportBytes,
    renderUnifiedReport,
    writeReportPdf,
    buildFinalPdfRelativePath,
    assertStudyUnchanged,
    getWhatsAppOutbox,
    mintWordLaunchToken,
    resolveRequestServerOrigin,
    buildStudyWordDocumentBytes,
    requireRecordPermissionInline,
    auditRecordAccess,
    denyRecordPermissionInline,
    sanitizeTemplate,
    sanitizeStructuredTemplateJson,
    eventBus = defaultEventBus,
    ALLOWED_MODALITIES
  } = deps;

  app.put('/api/studies/:id/report', requireAuth, studyMutationLock, async (req, res) => {
    try {
      const licenseState = await db.getSystemLicenseState();
      if (!licenseState.is_active) {
        return res.status(403).json({
          error: licenseState.message || 'يلزم تفعيل ترخيص المنظومة على هذا الجهاز للمتابعة.',
          code: 'LICENSE_REQUIRED',
          hardware_id: licenseState.hardware_id,
          license_status: licenseState.status
        });
      }
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

      const targetStatus = req.body.status === 'final' ? 'completed' : req.body.status;
      const sanitizedReport = sanitizeHtml(req.body.report_text || '');
      const signedByName = resolveReportSignature(req.body.signature_name, req.user);
      const assertReportUpdate = async (existing) => {
        if (!existing) throw financeError(404, 'الفحص غير موجود.');
        const denied = checkStudyTransition(existing, req.user, 'report', targetStatus);
        if (denied) throw denied;
        await assertReportAuthor(existing, req.user);
        if (req.body.expected_report_text !== undefined && sanitizeHtml(req.body.expected_report_text) !== sanitizeHtml(existing.report_text || '')) throw financeError(409, 'تغير التقرير في جلسة أخرى؛ أعد تحميل الحالة قبل الحفظ.');
        if (existing.status === 'completed' || existing.signed_at) throw financeError(409, 'التقرير معتمد ومقفل.');
        // The displayed name is editable; authorization and audit identity still
        // come from the session. Reject empty reports and missing target status.
        const reportText = (sanitizedReport ? stripHtmlToPlainText(sanitizedReport) : '').replace(/[\s\u200b-\u200d\ufeff]/g, '');
        if (targetStatus === 'completed' && (!reportText || !signedByName)) {
          throw financeError(400, 'لا يمكن اعتماد تقرير فارغ أو بدون اسم الموقّع.');
        }
      };
      let writtenPdf = null;
      let finalPdfRelativePath = null;
      let updated;
      let clinicalWarnings = [];
      try {
        // Render the unified PDF (LibreOffice may take seconds) BEFORE taking the
        // SQLite write lock, so reception/finance writes are never blocked by it.
        // The transaction then re-validates and commits only if nothing changed.
        const snapshot = await reportStudy(db, id);
        await assertReportUpdate(snapshot);
        const nextClinicalDataJson = sanitizeClinicalDataJson(req.body.clinical_data, snapshot.clinical_data_json);
        const parsedNextClinicalData = parseClinicalDataJson(nextClinicalDataJson);

        if (targetStatus === 'completed') {
          const physioPackage = snapshot.package_id
            ? await db.get(`SELECT id, package_code, total_sessions, used_sessions, remaining_sessions FROM physio_packages WHERE id = ?`, [snapshot.package_id]).catch(() => null)
            : null;
          const guardResult = evaluateClinicalGuard({
            study: snapshot,
            reportHtml: sanitizedReport,
            clinicalData: parsedNextClinicalData,
            facilityMode: licenseState.facility_mode,
            physioPackage
          });
          clinicalWarnings = guardResult.warnings;
          if (!guardResult.ok && req.body.force_approve !== true) {
            return res.status(422).json({
              error: guardResult.warnings[0].message,
              code: 'CLINICAL_GUARD_WARNING',
              specialty: guardResult.specialty,
              clinical_warnings: guardResult.warnings,
              can_force_approve: true
            });
          }
        }
        const renderOpts = {
          ...(req.body.single_page_fit ? { singlePageFit: true } : {}),
          clinicalData: parsedNextClinicalData
        };
        const revision = targetStatus === 'completed' ? crypto.randomUUID() : null;
        if (revision) {
          const bytes = req.body.review_id
            ? await reviewedReportBytes(snapshot, sanitizedReport, req.user, req.body.review_id, signedByName)
            : (await renderUnifiedReport(snapshot, sanitizedReport, signedByName, renderOpts)).bytes;
          writtenPdf = writeReportPdf(snapshot, revision, 'approved', bytes);
          finalPdfRelativePath = buildFinalPdfRelativePath(snapshot, revision);
        }
        updated = await db.withTransaction(async tx => {
          const existing = await reportStudy(tx, id);
          await assertReportUpdate(existing);
          assertStudyUnchanged(snapshot, existing);
          await tx.run(
            `UPDATE studies SET report_text = ?, clinical_data_json = ?, status = ?, report_stage = ?, signed_by_name = ?,
              signed_at = CASE WHEN ? IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END,
              approved_pdf_revision = ?, final_pdf_path = ?, draft_pdf_revision = NULL WHERE id = ?`,
            [
              sanitizedReport,
              nextClinicalDataJson,
              targetStatus,
              targetStatus === 'completed' ? 'final' : (req.body.report_stage === 'partial' ? 'partial' : (targetStatus === 'in_progress' ? 'draft' : 'none')),
              signedByName,
              revision,
              revision,
              finalPdfRelativePath,
              id
            ]
          );
          if (existing.status !== targetStatus || targetStatus === 'completed') {
            await logStudyTransition(tx, existing, req.user, targetStatus, 'report', 'accepted', {
              signature_name: signedByName,
              ...(finalPdfRelativePath ? { final_pdf_path: finalPdfRelativePath } : {})
            });
          }
          return tx.get(
            `SELECT s.*, p.patient_code, p.full_name, p.english_name, p.age, p.gender, p.phone, p.referring_doctor,
                    doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
             FROM studies s
             INNER JOIN patients p ON p.id = s.patient_id
             LEFT JOIN users doc ON doc.id = s.assigned_doctor_id
             WHERE s.id = ?`,
            [id]
          );
        });
      } catch (error) {
        if (writtenPdf) fs.rmSync(writtenPdf, { force: true });
        throw error;
      }
      const enriched = attachStudyFolderMeta(updated);

      let whatsappOutboxResult = undefined;
      // Enqueuing builds a DRAFT (a handoff the clinician still has to act on);
      // the delivery itself is gated on the outbox routes. Gating here as well
      // would silently break a documented workflow while adding no privacy.
      const whatsAppOutbox = typeof getWhatsAppOutbox === 'function' ? getWhatsAppOutbox() : null;
      if (targetStatus === 'completed' && req.body.auto_queue_whatsapp === true && whatsAppOutbox) {
        try {
          const queued = await whatsAppOutbox.enqueueApprovedStudyPdf({
            studyId: enriched.id,
            userId: req.user.id,
            phone: req.body.whatsapp_phone,
            recipient: req.body.whatsapp_recipient || 'patient'
          });
          whatsappOutboxResult = { queued: true, ...queued };
        } catch (waErr) {
          whatsappOutboxResult = { queued: false, error: waErr.message };
        }
      }

      if (targetStatus === 'completed') {
        void eventBus.safeEmit(EVENTS.REPORT_APPROVED, { study: enriched });
        broadcastEvent('study:report_completed', {
          study_id: enriched.id,
          accession_number: enriched.accession_number,
          full_name: enriched.full_name,
          modality: enriched.modality,
          study_name: enriched.study_name,
          final_pdf_url: enriched.final_pdf_url
        });
      } else {
        broadcastEvent('study:updated', {
          study_id: enriched.id,
          status: enriched.status,
          accession_number: enriched.accession_number,
          full_name: enriched.full_name,
          modality: enriched.modality,
          study_name: enriched.study_name
        });
      }

      res.json({
        ...enriched,
        ...(clinicalWarnings.length ? { clinical_warnings: clinicalWarnings } : {}),
        ...(whatsappOutboxResult ? { whatsapp_outbox: whatsappOutboxResult } : {}),
        message: targetStatus === 'completed' ? 'تم اعتماد وحفظ التقرير الطبي بنجاح.' : 'تم حفظ مسودة التقرير.'
      });
    } catch (err) {
      await logRejectedTransition(req.user, err);
      console.error('PUT /api/studies/:id/report error:', err);
      financeFail(res, err, 'تعذر حفظ التقرير الطبي.');
    }
  });

  // Preview is rendered with the same server pipeline but remains unsigned and is
  // never published as the approved artifact or stored as a completed report.
  app.post('/api/studies/:id/report-preview', requireRoles('doctor', 'admin'), studyMutationLock, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id), html = sanitizeHtml(req.body?.report_text || '');
      if (!id || !reportDocuments.plainText(html).trim()) throw financeError(400, 'اكتب نص التقرير أولاً.');
      // Read-only: no transaction, so rendering never holds the SQLite write lock.
      const study = await reportStudy(db, id);
      if (!study) throw financeError(404, 'الفحص غير موجود.');
      await assertReportAuthor(study, req.user);
      if (['completed', 'cancelled'].includes(study.status) || study.signed_at) throw financeError(409, 'التقرير مقفل.');
      const previewClinicalData = req.body?.clinical_data !== undefined
        ? parseClinicalDataJson(sanitizeClinicalDataJson(req.body.clinical_data, study.clinical_data_json))
        : parseClinicalDataJson(study.clinical_data_json);
      const merged = await renderUnifiedReport(study, html, 'PREVIEW - NOT APPROVED', { clinicalData: previewClinicalData });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Report-Renderer', merged.renderer);
      res.type('application/pdf').send(merged.bytes);
    } catch (error) { financeFail(res, error, 'تعذر تجهيز معاينة الملف الموحد.'); }
  });

  app.post('/api/studies/:id/word-template', requireRoles('doctor', 'admin'), studyMutationLock, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id), templateId = req.body?.template_id ? parsePositiveId(req.body.template_id) : null;
      if (!id || (req.body?.template_id && !templateId)) throw financeError(400, 'اختر فحصاً وقالباً صالحين.');
      const study = await reportStudy(db, id);
      if (!study) throw financeError(404, 'الفحص غير موجود.');
      await assertReportAuthor(study, req.user);
      if (['completed', 'cancelled'].includes(study.status) || study.signed_at) throw financeError(409, 'التقرير مقفل.');
      const { rawToken } = await mintWordLaunchToken(id, req.user, {
        templateId,
        signatureName: req.body?.signature_name
      });
      const serverUrl = resolveRequestServerOrigin(req);
      const bytes = await buildStudyWordDocumentBytes(study, {
        templateId,
        reportText: req.body?.report_text,
        forceTemplate: Boolean(templateId),
        customProps: {
          studyId: String(id),
          launchToken: rawToken,
          serverUrl
        }
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="report-${id}.docx"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(bytes);
    } catch (error) { financeFail(res, error, 'تعذر إنشاء ملف Word.'); }
  });

  // Zero-Download Word Workflow: mint a case-scoped ephemeral token for desktop-listener
  app.post('/api/studies/:id/word-launch-token', requireRoles('doctor', 'admin'), studyMutationLock, async (req, res) => {
    try {
      const licenseState = await db.getSystemLicenseState();
      if (!licenseState.is_active) {
        return res.status(403).json({
          error: licenseState.message || 'يلزم تفعيل ترخيص المنظومة على هذا الجهاز.',
          code: 'LICENSE_REQUIRED',
          hardware_id: licenseState.hardware_id
        });
      }
      if (!licenseState.capabilities.wordCompanion) {
        return res.status(403).json({
          error: 'ميزة Microsoft Word غير متاحة ضمن ترخيص هذا المركز.',
          code: 'CAPABILITY_NOT_LICENSED'
        });
      }
      const id = parsePositiveId(req.params.id);
      const rawTpl = req.body?.template_id;
      const templateId = rawTpl !== undefined && rawTpl !== null && rawTpl !== '' ? parsePositiveId(rawTpl) : null;
      if (!id || (rawTpl !== undefined && rawTpl !== null && rawTpl !== '' && !templateId)) {
        throw financeError(400, 'اختر فحصاً وقالباً صالحين.');
      }
      const study = await reportStudy(db, id);
      if (!study) throw financeError(404, 'الفحص غير موجود.');
      await assertReportAuthor(study, req.user);
      if (['completed', 'cancelled'].includes(study.status) || study.signed_at) {
        throw financeError(409, 'التقرير معتمد أو ملغى ولا يمكن فتحه للتعديل.');
      }
      if (templateId) {
        const tpl = await db.get('SELECT id FROM report_templates WHERE id = ?', [templateId]);
        if (!tpl) throw financeError(404, 'القالب المختار غير موجود.');
      }
      const { rawToken, signatureName } = await mintWordLaunchToken(id, req.user, {
        templateId,
        signatureName: req.body?.signature_name
      });
      res.status(201).json({
        token: rawToken,
        study_id: id,
        template_id: templateId,
        signature_name: signatureName,
        expires_in_seconds: 7200
      });
    } catch (error) {
      financeFail(res, error, 'تعذر إصدار رمز فتح Word المباشر.');
    }
  });

  // Zero-Download Word Workflow: download pre-populated DOCX with patient demographics, letterhead, template & Add-in custom properties
  app.get('/api/studies/:id/word-report', authenticateWordLaunchOrSession, studyMutationLock, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      const queryTpl = req.query.template_id ? parsePositiveId(req.query.template_id) : null;
      if (!id || (req.query.template_id && !queryTpl)) {
        throw financeError(400, 'اختر فحصاً وقالباً صالحين.');
      }
      const study = await reportStudy(db, id);
      if (!study) throw financeError(404, 'الفحص غير موجود.');
      await assertReportAuthor(study, req.user);
      if (['completed', 'cancelled'].includes(study.status) || study.signed_at) {
        throw financeError(409, 'التقرير مقفل.');
      }
      const templateId = queryTpl || (req.wordLaunch ? req.wordLaunch.templateId : null);
      const forceTemplate = req.query.force_template === '1';
      const launchToken = req.wordLaunch?.rawToken
        || (await mintWordLaunchToken(id, req.user, { templateId })).rawToken;
      const serverUrl = resolveRequestServerOrigin(req);
      const bytes = await buildStudyWordDocumentBytes(study, {
        templateId,
        forceTemplate,
        customProps: {
          studyId: String(id),
          launchToken,
          serverUrl
        }
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="Report_Case_${id}.docx"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(bytes);
    } catch (error) {
      financeFail(res, error, 'تعذر تحميل ملف Word للحالة.');
    }
  });
  const { WordImportError } = require('../lib/word-import-error');
  const uploadWord = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 } }).single('document');
  app.post('/api/studies/:id/word-import', requireRoles('doctor', 'admin'), studyMutationLock, (req, res, next) => {
    uploadWord(req, res, err => {
      if (err || !req.file || !/\.docx$/i.test(req.file.originalname || '')) return res.status(400).json({ error: 'اختر ملف DOCX صالحاً لا يزيد عن 10 ميجابايت.' });
      next();
    });
  }, async (req, res) => {
    let written = null;
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) throw financeError(400, 'معرّف الفحص غير صالح.');
      let html;
      try { html = await reportDocuments.importDocx(req.file.buffer, sanitizeHtml); }
      catch (error) {
        if (error instanceof WordImportError) return res.status(400).json({ error: error.message, code: error.code });
        throw error;
      }
      const assertImportAllowed = async (study) => {
        if (!study) throw financeError(404, 'الفحص غير موجود.');
        const denied = checkStudyTransition(study, req.user, 'report', 'in_progress');
        if (denied) throw denied;
        await assertReportAuthor(study, req.user);
      };
      // Do not start or commit an import after the uploading client has gone away.
      // A disconnect racing an in-flight database commit still has an unknown result.
      const assertConnected = () => {
        if (req.aborted || res.destroyed) throw financeError(499, 'انقطع الاتصال أثناء استيراد Word.');
      };
      // Render before the write transaction (see PUT /report), then re-validate.
      assertConnected();
      const snapshot = await reportStudy(db, id);
      await assertImportAllowed(snapshot);
      const revision = crypto.randomUUID();
      const merged = await renderUnifiedReport(snapshot, html, '');
      assertConnected();
      written = writeReportPdf(snapshot, revision, 'draft', merged.bytes);
      const result = await db.withTransaction(async tx => {
        const study = await reportStudy(tx, id);
        await assertImportAllowed(study);
        assertStudyUnchanged(snapshot, study);
        assertConnected();
        await tx.run("UPDATE studies SET report_text=?, status='in_progress', signed_by_name='', signed_at=NULL, draft_pdf_revision=? WHERE id=?", [html, revision, id]);
        await db.createAuditLog({ study_id: id, action_type: 'edit', old_values: JSON.stringify({status: study.status}),
          new_values: JSON.stringify({status:'in_progress', word_import: true, renderer:merged.renderer}), reason:'word_import', changed_by:req.user.id }, tx);
        return { study: await reportStudy(tx, id), renderer: merged.renderer };
      });
      const enriched = attachStudyFolderMeta(result.study);
      broadcastEvent('study:updated', {study_id:id, status:enriched.status});
      res.json({ study: enriched, renderer: result.renderer, message:'تم استيراد Word وتجهيز مسودة الملف الموحد. راجعها قبل الاعتماد.' });
    } catch (error) {
      if (written) fs.rmSync(written, {force:true});
      await logRejectedTransition(req.user, error);
      financeFail(res, error, 'تعذر استيراد Word أو دمج المرفقات.');
    }
  });

  // Zero-Download Word Workflow: automatic sync from desktop-listener on Ctrl+S (Draft) or Finalize (Final)
  const uploadWordSync = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 4, fieldSize: 4096 }
  }).single('document');
  const rawWordSync = express.raw({
    type: [
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/octet-stream'
    ],
    limit: '10mb'
  });

  app.options('/api/studies/:id/word-sync', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Report-Status, X-Signature-Name');
    res.status(204).end();
  });

  app.post(
    '/api/studies/:id/word-sync',
    (req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Report-Status, X-Signature-Name');
      next();
    },
    authenticateWordLaunchOrSession,
    studyMutationLock,
    (req, res, next) => {
      const ct = String(req.headers['content-type'] || '').toLowerCase();
      if (ct.startsWith('multipart/form-data')) {
        return uploadWordSync(req, res, (err) => {
          if (err || !req.file) {
            return res.status(400).json({ error: 'اختر ملف DOCX صالحاً لا يزيد عن 10 ميجابايت.' });
          }
          req._wordBuffer = req.file.buffer;
          return next();
        });
      }
      return rawWordSync(req, res, (err) => {
        if (err || !Buffer.isBuffer(req.body) || req.body.length === 0) {
          return res.status(400).json({ error: 'ملف DOCX المرسل فارغ أو يتجاوز 10 ميجابايت.' });
        }
        req._wordBuffer = req.body;
        return next();
      });
    },
    async (req, res) => {
      let written = null;
      try {
        const id = parsePositiveId(req.params.id);
        if (!id) throw financeError(400, 'معرّف الفحص غير صالح.');

        const rawStatus = String(
          req.query.status ||
          (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body.status : '') ||
          req.get('x-report-status') ||
          'in_progress'
        ).trim().toLowerCase();

        let targetStatus;
        let reportStage;
        if (rawStatus === 'final' || rawStatus === 'completed') {
          targetStatus = 'completed';
          reportStage = 'final';
        } else if (rawStatus === 'partial') {
          targetStatus = 'in_progress';
          reportStage = 'partial';
        } else if (rawStatus === 'draft' || rawStatus === 'in_progress') {
          targetStatus = 'in_progress';
          reportStage = 'draft';
        } else {
          throw financeError(400, 'حالة مزامنة التقرير غير صالحة (استخدم draft أو partial أو final).');
        }

        let html;
        try {
          html = await reportDocuments.importDocx(req._wordBuffer, sanitizeHtml);
        } catch (error) {
          if (error instanceof WordImportError) {
            return res.status(400).json({ error: error.message, code: error.code });
          }
          throw error;
        }

        const rawSig = req.query.signature_name
          || (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) ? req.body.signature_name : '')
          || req.get('x-signature-name')
          || (req.wordLaunch ? req.wordLaunch.signatureName : '')
          || undefined;
        const signedByName = targetStatus === 'completed'
          ? resolveReportSignature(rawSig, req.user)
          : '';

        const assertSyncAllowed = async (existing) => {
          if (!existing) throw financeError(404, 'الفحص غير موجود.');
          const denied = checkStudyTransition(existing, req.user, 'report', targetStatus);
          if (denied) throw denied;
          await assertReportAuthor(existing, req.user);
          if (existing.status === 'completed' || existing.signed_at) {
            throw financeError(409, 'التقرير معتمد ومقفل.');
          }
          if (targetStatus === 'completed') {
            const plain = (html ? stripHtmlToPlainText(html) : '').replace(/[\s\u200b-\u200d\ufeff]/g, '');
            if (!plain || !signedByName) {
              throw financeError(400, 'لا يمكن اعتماد تقرير فارغ أو بدون اسم الموقّع.');
            }
          }
        };

        const assertConnected = () => {
          if (req.aborted || res.destroyed) throw financeError(499, 'انقطع الاتصال أثناء مزامنة Word.');
        };

        assertConnected();
        const snapshot = await reportStudy(db, id);
        await assertSyncAllowed(snapshot);
        const revision = crypto.randomUUID();
        const bannerSigner = targetStatus === 'completed'
          ? signedByName
          : (reportStage === 'partial' ? 'PRELIMINARY / PARTIAL REPORT' : '');
        const merged = await renderUnifiedReport(snapshot, html, bannerSigner);
        assertConnected();
        written = writeReportPdf(snapshot, revision, targetStatus === 'completed' ? 'approved' : 'draft', merged.bytes);
        const finalPdfRelativePath = targetStatus === 'completed'
          ? buildFinalPdfRelativePath(snapshot, revision)
          : null;

        const result = await db.withTransaction(async (tx) => {
          const existing = await reportStudy(tx, id);
          await assertSyncAllowed(existing);
          assertStudyUnchanged(snapshot, existing);
          assertConnected();

          if (targetStatus === 'completed') {
            await tx.run(
              `UPDATE studies
               SET report_text = ?,
                   status = 'completed',
                   report_stage = 'final',
                   signed_by_name = ?,
                   signed_at = CURRENT_TIMESTAMP,
                   approved_pdf_revision = ?,
                   final_pdf_path = ?,
                   draft_pdf_revision = NULL
               WHERE id = ?`,
              [html, signedByName, revision, finalPdfRelativePath, id]
            );
            await tx.run(`UPDATE word_launch_tokens SET finalized_at = CURRENT_TIMESTAMP WHERE study_id = ?`, [id]);
            await logStudyTransition(tx, existing, req.user, 'completed', 'report', 'accepted', {
              signature_name: signedByName,
              word_sync: true,
              report_stage: 'final',
              renderer: merged.renderer,
              final_pdf_path: finalPdfRelativePath
            });
          } else {
            await tx.run(
              `UPDATE studies
               SET report_text = ?,
                   status = 'in_progress',
                   report_stage = ?,
                   signed_by_name = '',
                   signed_at = NULL,
                   draft_pdf_revision = ?
               WHERE id = ?`,
              [html, reportStage, revision, id]
            );
            if (req.wordLaunch?.tokenHash) {
              await tx.run(
                `UPDATE word_launch_tokens SET expires_at = datetime('now', '+2 hours') WHERE token_hash = ?`,
                [req.wordLaunch.tokenHash]
              );
            }
            await db.createAuditLog({
              study_id: id,
              action_type: 'edit',
              old_values: JSON.stringify({ status: existing.status, report_stage: existing.report_stage || 'none' }),
              new_values: JSON.stringify({ status: 'in_progress', report_stage: reportStage, word_sync: true, renderer: merged.renderer }),
              reason: `word_sync_${reportStage}`,
              changed_by: req.user.id
            }, tx);
          }

          const updatedStudy = await tx.get(
            `SELECT s.*, p.patient_code, p.full_name, p.english_name, p.age, p.gender, p.phone, p.referring_doctor,
                    doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
             FROM studies s
             INNER JOIN patients p ON p.id = s.patient_id
             LEFT JOIN users doc ON doc.id = s.assigned_doctor_id
             WHERE s.id = ?`,
            [id]
          );
          return { study: updatedStudy, renderer: merged.renderer };
        });

        const enriched = attachStudyFolderMeta(result.study);
        let whatsappOutboxResult = undefined;
        const autoQueueWa = req.query.auto_queue_whatsapp === '1'
          || (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && req.body.auto_queue_whatsapp === 'true');
        // Drafts are workflow; DELIVERY is gated once, on the outbox routes
        // (share_documents), which every send path converges on.
        const whatsAppOutbox = typeof getWhatsAppOutbox === 'function' ? getWhatsAppOutbox() : null;
        if (targetStatus === 'completed' && autoQueueWa && whatsAppOutbox) {
          try {
            const queued = await whatsAppOutbox.enqueueApprovedStudyPdf({
              studyId: enriched.id,
              userId: req.user.id,
              recipient: 'patient'
            });
            whatsappOutboxResult = { queued: true, ...queued };
          } catch (waErr) {
            whatsappOutboxResult = { queued: false, error: waErr.message };
          }
        }

        if (targetStatus === 'completed') {
          broadcastEvent('study:report_completed', {
            study_id: enriched.id,
            source: 'word_listener',
            accession_number: enriched.accession_number,
            full_name: enriched.full_name,
            modality: enriched.modality,
            study_name: enriched.study_name,
            final_pdf_url: enriched.final_pdf_url
          });
          broadcastEvent('study:approved_pdf_ready', {
            study_id: enriched.id,
            revision: enriched.approved_pdf_revision,
            final_pdf_url: enriched.final_pdf_url
          });
        } else {
          broadcastEvent('study:updated', {
            study_id: enriched.id,
            status: enriched.status,
            report_stage: reportStage,
            source: 'word_listener',
            accession_number: enriched.accession_number,
            full_name: enriched.full_name,
            modality: enriched.modality,
            study_name: enriched.study_name,
            draft_pdf_url: enriched.draft_pdf_url
          });
        }

        res.json({
          study: { ...enriched, report_stage: reportStage },
          report_stage: reportStage,
          renderer: result.renderer,
          ...(whatsappOutboxResult ? { whatsapp_outbox: whatsappOutboxResult } : {}),
          message: targetStatus === 'completed'
            ? 'تم اعتماد التقرير من Word وتوليد ملف PDF النهائي بنجاح.'
            : (reportStage === 'partial'
              ? 'تم حفظ التقرير المبدئي (Partial) من Word بنجاح.'
              : 'تمت مزامنة مسودة Word تلقائياً مع السيرفر.')
        });
      } catch (error) {
        if (written) fs.rmSync(written, { force: true });
        await logRejectedTransition(req.user, error);
        financeFail(res, error, 'تعذر مزامنة ملف Word مع السيرفر.');
      }
    }
  );
  app.get('/api/studies/:id/draft-pdf', requireRoles('doctor', 'admin'), resolveStudyMiddleware, async (req, res) => {
    try {
      await assertReportAuthor(req.studyRecord, req.user);
      const file = getDraftPdfPath(req.studyRecord);
      if (!file || req.query.v !== req.studyRecord.draft_pdf_revision || !fs.existsSync(file)) return res.status(404).json({error:'مسودة الملف غير متاحة.'});
      res.setHeader('Cache-Control', 'no-store');
      res.type('application/pdf').sendFile(file);
    } catch (error) { financeFail(res, error, 'تعذر فتح المسودة.'); }
  });

  app.put('/api/studies/:id/approved-pdf', requireAuth, (_req, res) => {
    res.status(403).json({ error: 'الملف المعتمد ينشئه الخادم عند توقيع التقرير فقط.' });
  });

  app.get('/api/studies/:id/approved-pdf', requireAuth, resolveStudyMiddleware, async (req, res) => {
    try {
      // Delivering the approved document out of the system is the "print
      // authorized documents" capability; it is gated server-side, never by a
      // hidden button. Refusals are audited with the patient they belong to.
      const perms = await requireRecordPermissionInline(req, res, 'print_documents');
      if (!perms) {
        await auditRecordAccess(req, req.studyRecord.patient_id, {
          studyId: req.studyRecord.id,
          action: 'document_print_denied',
          entityType: 'study',
          entityId: req.studyRecord.id,
          permission: 'print_documents'
        });
          // Respond only AFTER the refusal is recorded, so the audit
          // row exists by the time the caller sees the 403.
          return denyRecordPermissionInline(req, res, 'print_documents');
      }
      const study = req.studyRecord;
      await assertUnpaidDeliveryAllowed(study, req.user);
      const file = getApprovedPdfPath(study);
      if (!file || req.query.v !== study.approved_pdf_revision || !fs.existsSync(file)) {
        return res.status(404).json({ error: 'ملف هذا الاعتماد غير متاح.' });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.sendFile(file);
    } catch (err) {
      if (err && err.code) return res.status(err.status || 403).json({ error: err.message, code: err.code });
      financeFail(res, err, 'تعذر تحميل الملف المعتمد.');
    }
  });

  // ─── Comprehensive unified PDF (report + exam images + attached PDFs) ─────────
  // Saved by the doctor's workstation after "اعتماد / طباعة الملف الشامل" and used
  // as the single ready-to-print / ready-to-send file for reception & WhatsApp.
  app.post('/api/studies/:id/comprehensive-pdf', requireAuth, (_req, res) => {
    res.status(403).json({ error: 'الملف المعتمد مقفل ولا يقبل الرفع المباشر.' });
  });

  app.get('/api/studies/:id/comprehensive-pdf', requireAuth, resolveStudyMiddleware, async (req, res) => {
    try {
      const perms = await requireRecordPermissionInline(req, res, 'print_documents');
      if (!perms) {
        await auditRecordAccess(req, req.studyRecord.patient_id, {
          studyId: req.studyRecord.id,
          action: 'document_print_denied',
          entityType: 'study',
          entityId: req.studyRecord.id,
          permission: 'print_documents'
        });
          // Respond only AFTER the refusal is recorded, so the audit
          // row exists by the time the caller sees the 403.
          return denyRecordPermissionInline(req, res, 'print_documents');
      }
      const study = req.studyRecord;
      await assertUnpaidDeliveryAllowed(study, req.user);
      const file = getComprehensivePdfPath(study);
      if (!file || !fs.existsSync(file)) {
        return res.status(404).json({ error: 'الملف الموحّد غير متاح بعد.' });
      }
      const safeCode = String(study.patient_code || study.patient_id || 'patient').replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeAcc = String(study.accession_number || study.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      const forceDownload = req.query.download === '1' || req.query.download === 'true';
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${forceDownload ? 'attachment' : 'inline'}; filename="Report_${safeCode}_${safeAcc}.pdf"`);
      res.sendFile(file);
    } catch (err) {
      if (err && err.code) return res.status(err.status || 403).json({ error: err.message, code: err.code });
      financeFail(res, err, 'تعذر تحميل الملف الموحّد.');
    }
  });

  app.get(['/api/templates', '/api/report_templates'], requireAuth, async (req, res) => {
    try {
      let rows;
      if (req.query.modality && ALLOWED_MODALITIES.includes(req.query.modality)) {
        rows = await db.all(
          `SELECT * FROM report_templates
           WHERE modality = ?
             AND (template_scope = 'center' OR template_scope IS NULL OR owner_user_id = ?)
           ORDER BY id ASC`,
          [req.query.modality, req.user.id]
        );
      } else {
        rows = await db.all(
          `SELECT * FROM report_templates
           WHERE template_scope = 'center' OR template_scope IS NULL OR owner_user_id = ?
           ORDER BY modality ASC, id ASC`,
          [req.user.id]
        );
      }
      res.json(rows.map(sanitizeTemplate));
    } catch (err) {
      console.error('GET /api/report_templates error:', err);
      res.status(500).json({ error: 'تعذر تحميل قوالب التقارير.' });
    }
  });

  app.get(['/api/templates/:id', '/api/report_templates/:id'], requireAuth, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرف القالب غير صحيح.' });
      const template = await db.get(`SELECT * FROM report_templates WHERE id = ?`, [id]);
      if (!template) return res.status(404).json({ error: 'القالب غير موجود.' });
      if (template.template_scope === 'personal' && Number(template.owner_user_id) !== Number(req.user.id) && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'هذا القالب الشخصي خاص بطبيب آخر.' });
      }
      res.json(sanitizeTemplate(template));
    } catch (err) {
      console.error('GET /api/report_templates/:id error:', err);
      res.status(500).json({ error: 'تعذر تحميل بيانات القالب.' });
    }
  });

  app.post('/api/templates', requireRoles('admin', 'doctor'), async (req, res) => {
    try {
      const modality = req.body.modality;
      const title = cleanText(req.body.title, 200);
      const exam_name = cleanText(req.body.exam_name || '', 200);
      const template_body = sanitizeHtml(req.body.template_body || '');
      const structured_json = sanitizeStructuredTemplateJson(req.body.structured_json !== undefined ? req.body.structured_json : req.body.structured);
      const template_scope = req.body.template_scope === 'personal' ? 'personal' : 'center';
      const owner_user_id = template_scope === 'personal' ? req.user.id : null;

      if (!ALLOWED_MODALITIES.includes(modality)) {
        return res.status(400).json({ error: 'نوع الجهاز غير صالح.' });
      }
      if (!title || (!template_body && structured_json === '{}')) {
        return res.status(400).json({ error: 'عنوان القالب ومحتوى التقرير مطلوبان.' });
      }

      const result = await db.run(
        `INSERT INTO report_templates (modality, title, exam_name, template_body, structured_json, template_scope, owner_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [modality, title, exam_name, template_body || '<p></p>', structured_json, template_scope, owner_user_id]
      );
      const created = await db.get(`SELECT * FROM report_templates WHERE id = ?`, [result.lastID]);
      res.status(201).json(sanitizeTemplate(created));
    } catch (err) {
      console.error('POST /api/templates error:', err);
      res.status(500).json({ error: 'تعذر إضافة القالب.' });
    }
  });

  app.post('/api/templates/seed-defaults', requireRoles('admin', 'doctor'), async (_req, res) => {
    try {
      const defaults = [
        {
          modality: 'CT',
          title: 'CT Brain (Normal)',
          exam_name: 'CT Brain',
          template_body: '<h3><strong>CT SCAN OF THE BRAIN (NON-CONTRAST)</strong></h3><p><strong>TECHNIQUE:</strong> Axial multi-slice CT cuts of the brain were obtained from the skull base to the vertex.</p><p><strong>FINDINGS:</strong></p><ul><li>Normal cerebral and cerebellar parenchymal attenuation with preserved grey-white matter differentiation.</li><li>No acute intracranial hemorrhage, mass effect, or midline shift.</li><li>Ventricular system, basal cisterns, and cortical sulci appear symmetrical and age-appropriate.</li><li>Intact visualized calvarium and paranasal sinuses.</li></ul><p><strong>OPINION:</strong> Unremarkable non-contrast CT examination of the brain.</p>'
        },
        {
          modality: 'CT',
          title: 'HRCT Chest (Normal)',
          exam_name: 'CT Chest',
          template_body: '<h3><strong>HIGH-RESOLUTION CT SCAN OF THE CHEST</strong></h3><p><strong>TECHNIQUE:</strong> Volumetric multi-detector helical CT scan of the thorax with lung and mediastinal windows.</p><p><strong>FINDINGS:</strong></p><ul><li>Both lung fields are clear with no focal consolidation, ground-glass opacity, or pulmonary nodules.</li><li>Normal tracheobronchial tree and patent central airways.</li><li>Normal cardiomediastinal contour with no mediastinal or hilar lymphadenopathy.</li><li>No pleural or pericardial effusion.</li></ul><p><strong>OPINION:</strong> Normal high-resolution CT examination of the chest.</p>'
        },
        {
          modality: 'MRI',
          title: 'MRI Brain (Standard)',
          exam_name: 'MRI Brain',
          template_body: '<h3><strong>MRI OF THE BRAIN</strong></h3><p><strong>TECHNIQUE:</strong> Multiplanar T1W, T2W, FLAIR, and DWI sequences of the brain were acquired.</p><p><strong>FINDINGS:</strong></p><ul><li>Normal signal intensity of both cerebral hemispheres, basal ganglia, brainstem, and cerebellum.</li><li>No restricted diffusion on DWI/ADC to suggest acute ischemia.</li><li>Normal ventricular system with midline septum pellucidum.</li><li>Normal sellar, parasellar, and cerebellopontine angle regions.</li></ul><p><strong>OPINION:</strong> Normal MRI study of the brain.</p>'
        },
        {
          modality: 'MRI',
          title: 'MRI Lumbosacral Spine',
          exam_name: 'MRI Lumbar Spine',
          template_body: '<h3><strong>MRI OF THE LUMBOSACRAL SPINE</strong></h3><p><strong>TECHNIQUE:</strong> Sagittal and axial T1W, T2W, and STIR sequences of the lumbosacral spine.</p><p><strong>FINDINGS:</strong></p><ul><li>Preserved lumbar lordosis and normal vertebral body heights and marrow signal.</li><li>Intervertebral discs maintain normal height and T2 hydration with no significant disc herniation or canal stenosis.</li><li>Normal conus medullaris termination and cauda equina roots.</li><li>Bilateral neural foramina are patent at all lumbar levels.</li></ul><p><strong>OPINION:</strong> Unremarkable MRI of the lumbosacral spine.</p>'
        },
        {
          modality: 'US',
          title: 'Abdominal & Pelvic Ultrasound',
          exam_name: 'Pelvi-Abdominal US',
          template_body: '<h3><strong>ABDOMINAL &amp; PELVIC ULTRASOUND</strong></h3><p><strong>FINDINGS:</strong></p><ul><li><strong>Liver:</strong> Normal size, homogeneous echotexture, smooth outline, and no focal lesions or intrahepatic biliary dilatation.</li><li><strong>Gallbladder:</strong> Normal wall thickness, clear lumen, no calculi or pericholecystic fluid.</li><li><strong>Spleen &amp; Pancreas:</strong> Normal size and parenchymal echogenicity.</li><li><strong>Kidneys:</strong> Both kidneys show normal size, cortical thickness, and corticomedullary differentiation with no stones or hydronephrosis.</li><li><strong>Urinary Bladder &amp; Pelvis:</strong> Adequately distended with normal wall thickness and no free peritoneal fluid.</li></ul><p><strong>OPINION:</strong> Normal abdominal and pelvic sonographic study.</p>'
        },
        {
          modality: 'X-Ray',
          title: 'Chest X-Ray (PA View)',
          exam_name: 'Chest X-Ray',
          template_body: '<h3><strong>CHEST RADIOGRAPH (PA VIEW)</strong></h3><p><strong>FINDINGS:</strong></p><ul><li>Both lung zones are clear with normal bronchovascular markings and no focal consolidation.</li><li>Cardiomediastinal silhouette is within normal limits (normal cardiothoracic ratio).</li><li>Both costophrenic angles and hemidiaphragms are sharp and clear.</li><li>Visualized bony thorax and soft tissues are intact.</li></ul><p><strong>OPINION:</strong> Normal PA chest radiograph.</p>'
        },
        {
          modality: 'CLINIC',
          title: 'روشتة التهاب الجهاز التنفسي العلوي (URTI)',
          exam_name: 'كشف باطنة / عامة',
          template_body: '<p><strong>التشخيص:</strong> التهاب حاد بالجهاز التنفسي العلوي (Acute URTI).</p><p><strong>التوصيات:</strong> راحة تامة + سوائل دافئة + متابعة بعد 5 أيام عند اللزوم.</p>',
          structured: {
            diagnosis: 'التهاب حاد بالجهاز التنفسي العلوي (Acute URTI)',
            clinical_notes: 'احتقان بالحلق بدون علامات التهاب رئوي — ينصح بالراحة وتناول السوائل الدافئة.',
            follow_up: 'إعادة تقييم بعد 5 أيام في حال استمرار الحرارة',
            medications: [
              { drug: 'Augmentin 1g Tab', dose: 'قرص كل 12 ساعة بعد الأكل', duration: '7 أيام' },
              { drug: 'Panadol Advance 500mg Tab', dose: 'قرص كل 8 ساعات عند اللزوم', duration: '5 أيام' },
              { drug: 'Telfast 180mg Tab', dose: 'قرص مساءً قبل النوم', duration: '5 أيام' }
            ]
          }
        },
        {
          modality: 'CLINIC',
          title: 'روشتة آلام أسفل الظهر والشد العضلي',
          exam_name: 'كشف عظام / أعصاب',
          template_body: '<p><strong>التشخيص:</strong> شد عضلي قطني حاد (Acute Lumbar Myofascial Spasm).</p>',
          structured: {
            diagnosis: 'شد عضلي قطني حاد (Acute Lumbar Myofascial Spasm)',
            clinical_notes: 'تجنب حمل الأوزان الثقيلة والجلوس لفترات طويلة مع كمادات دافئة.',
            follow_up: 'متابعة بعد أسبوع أو تحويل لجلسات علاج طبيعي',
            medications: [
              { drug: 'Cataflam 50mg Tab', dose: 'قرص بعد الغداء والعشاء', duration: '5 أيام' },
              { drug: 'Myolgin Cap', dose: 'كبسولة كل 12 ساعة', duration: '5 أيام' },
              { drug: 'Controloc 40mg Tab', dose: 'قرص صباحاً قبل الإفطار بـ 30 دقيقة', duration: '7 أيام' }
            ]
          }
        },
        {
          modality: 'PHYSIO',
          title: 'بروتوكول تأهيل خشونة الركبة (Knee OA Rehab)',
          exam_name: 'جلسة تأهيل الركبة',
          template_body: '<p><strong>خطة التأهيل:</strong> تقوية العضلة الرباعية + موجات فوق صوتية علاجية + TENS لتخفيف الألم.</p>',
          structured: {
            physio_diagnosis: 'خشونة مفصل الركبة من الدرجة الثانية (Grade II Knee Osteoarthritis)',
            treatment_goals: 'تقليل الألم والتورم + استعادة المدى الحركي الكامل + تقوية العضلة الرباعية',
            modalities_used: 'TENS 15 min + Therapeutic Ultrasound 5 min + Hot Pack 10 min',
            home_program: 'تمارين Isometric Quadriceps + Straight Leg Raise (3 مجموعات × 10 عدات مرتين يومياً)',
            progress_note: 'تحسن ملحوظ في مستوى الألم أثناء المشي واستجابة جيدة للجلسة.'
          }
        },
        {
          modality: 'PHYSIO',
          title: 'بروتوكول تأهيل الانزلاق الغضروفي القطني',
          exam_name: 'جلسة تأهيل العمود الفقري',
          template_body: '<p><strong>خطة التأهيل:</strong> تمارين McKenzie + فك التقلص العضلي القطني + إرشادات قوام.</p>',
          structured: {
            physio_diagnosis: 'انزلاق غضروفي قطني L4-L5 مع تقلص عضلي مصاحب',
            treatment_goals: 'تخفيف الضغط العصبي + تحسين المرونة القطنية + تقوية عضلات البطن والظهر الأساسية',
            modalities_used: 'Interferential Current (IFC) 15 min + Infrared 10 min + Manual Myofascial Release',
            home_program: 'تمارين الإطالة القطنية الخفيفة وتجنب الانحناء الأمامي المفاجئ',
            progress_note: 'انخفاض تنميل الطرف السفلي وتحسن القدرة على الوقوف.'
          }
        },
        {
          modality: 'LAB',
          title: 'صورة دم كاملة طبيعية (Normal CBC Summary)',
          exam_name: 'صورة دم كاملة CBC',
          template_body: '<p><strong>CBC Interpretation:</strong> Normal hemoglobin level, total leukocytic count, differential count, and adequate platelet count with normocytic normochromic RBC indices.</p>',
          structured: {
            lab_summary: 'مؤشرات صورة الدم الكاملة (CBC) ضمن الحدود الفسيولوجية الطبيعية للسن والنوع دون دلائل أنيميا أو عدوى نشطة.'
          }
        }
      ];
      let added = 0;
      for (const item of defaults) {
        const exists = await db.get(
          `SELECT id FROM report_templates WHERE modality = ? AND title = ? COLLATE NOCASE`,
          [item.modality, item.title]
        );
        if (!exists) {
          await db.run(
            `INSERT INTO report_templates (modality, title, exam_name, template_body, structured_json) VALUES (?, ?, ?, ?, ?)`,
            [item.modality, item.title, item.exam_name, sanitizeHtml(item.template_body), sanitizeStructuredTemplateJson(item.structured)]
          );
          added += 1;
        }
      }
      const templates = await db.all(`SELECT * FROM report_templates ORDER BY modality ASC, id ASC`);
      res.json({ added, templates: templates.map(sanitizeTemplate) });
    } catch (err) {
      console.error('POST /api/templates/seed-defaults error:', err);
      res.status(500).json({ error: 'تعذر استيراد القوالب القياسية.' });
    }
  });

  app.put('/api/templates/:id', requireRoles('admin', 'doctor'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف القالب غير صالح.' });

      const existing = await db.get(`SELECT * FROM report_templates WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'القالب غير موجود.' });
      if (existing.template_scope === 'personal' && Number(existing.owner_user_id) !== Number(req.user.id) && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'لا يمكنك تعديل قالب شخصي يخص طبيباً آخر.' });
      }

      const modality = req.body.modality !== undefined ? req.body.modality : existing.modality;
      const title = req.body.title !== undefined ? cleanText(req.body.title, 200) : existing.title;
      const exam_name = req.body.exam_name !== undefined ? cleanText(req.body.exam_name || '', 200) : (existing.exam_name || '');
      const template_body = req.body.template_body !== undefined
        ? sanitizeHtml(req.body.template_body)
        : sanitizeHtml(existing.template_body);
      const structured_json = (req.body.structured_json !== undefined || req.body.structured !== undefined)
        ? sanitizeStructuredTemplateJson(req.body.structured_json !== undefined ? req.body.structured_json : req.body.structured)
        : sanitizeStructuredTemplateJson(existing.structured_json);

      if (!ALLOWED_MODALITIES.includes(modality)) {
        return res.status(400).json({ error: 'نوع الجهاز غير صالح.' });
      }
      if (!title || (!template_body && structured_json === '{}')) {
        return res.status(400).json({ error: 'عنوان القالب ومحتوى التقرير مطلوبان.' });
      }

      await db.run(
        `UPDATE report_templates SET modality = ?, title = ?, exam_name = ?, template_body = ?, structured_json = ? WHERE id = ?`,
        [modality, title, exam_name, template_body || '<p></p>', structured_json, id]
      );
      const updated = await db.get(`SELECT * FROM report_templates WHERE id = ?`, [id]);
      res.json(sanitizeTemplate(updated));
    } catch (err) {
      console.error('PUT /api/templates/:id error:', err);
      res.status(500).json({ error: 'تعذر تحديث القالب.' });
    }
  });

  app.delete('/api/templates/:id', requireRoles('admin', 'doctor'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف القالب غير صالح.' });

      const existing = await db.get(`SELECT id, template_scope, owner_user_id FROM report_templates WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'القالب غير موجود.' });
      if (existing.template_scope === 'personal' && Number(existing.owner_user_id) !== Number(req.user.id) && req.user.role !== 'admin') {
        return res.status(403).json({ error: 'لا يمكنك حذف قالب شخصي يخص طبيباً آخر.' });
      }

      const result = await db.run(`DELETE FROM report_templates WHERE id = ?`, [id]);
      if (result.changes === 0) return res.status(404).json({ error: 'القالب غير موجود.' });
      res.json({ message: 'تم حذف القالب بنجاح.' });
    } catch (err) {
      console.error('DELETE /api/templates/:id error:', err);
      res.status(500).json({ error: 'تعذر حذف القالب.' });
    }
  });
};
