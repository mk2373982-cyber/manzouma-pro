'use strict';

const fs = require('fs');
const path = require('path');
const archiver = require('archiver');
const { formatDisplayEnglishName } = require('../lib/worklist-format');

module.exports = function registerStudyRoutes(app, deps) {
  const {
    db,
    computeStudyFields,
    recordCancellationRefund,
    deleteAuditedAttachment,
    requireAuth,
    requireRoles,
    requireManagerPin,
    requireStudyWorkflowRole,
    authorizeStudyEdit,
    enforceReceiptLockForNonAdmin,
    studyMutationLock,
    resolveStudyMiddleware,
    requireEditableMedia,
    uploadStudyImages,
    pacsService,
    cleanText,
    parsePositiveId,
    isValidDateString,
    financeError,
    financeMoney,
    financeFail,
    broadcastEvent,
    studyProviderScope,
    providerScopeSql,
    providerScopeAllows,
    attachStudyFolderMeta,
    validateVisitItem,
    getEffectiveFeatureToggles,
    logStudyTransition,
    logStudyEdit,
    logRejectedTransition,
    checkStudyTransition,
    assertReceiptLockUnlockedInTx,
    assertUnpaidDeliveryAllowed,
    studyInstanceUidFor,
    ensureStudyUploadDir,
    removeStudyUploadDir,
    listStudyImages,
    listStudyDocuments,
    isPdfUpload,
    savePdfDocument,
    saveStudyImage,
    getStudyImageFiles,
    getComprehensivePdfPath,
    buildStandaloneReportHtml,
    stripHtmlToPlainText,
    reportStudy,
    requireRecordPermissionInline,
    auditRecordAccess,
    denyRecordPermissionInline,
    ALLOWED_MODALITIES,
    ALLOWED_STATUSES,
    ALLOWED_PAYMENT_METHODS,
    ALLOWED_IMAGE_EXTS,
    ALLOWED_DOCUMENT_EXTS,
    RADIOLOGY_MODALITIES,
    STUDY_IMAGE_NAME_RE
  } = deps;

  app.get('/api/studies', requireAuth, async (req, res) => {
    try {
      const conditions = [];
      const params = [];

      if (req.query.modality && ALLOWED_MODALITIES.includes(req.query.modality)) {
        conditions.push(`s.modality = ?`);
        params.push(req.query.modality);
      }
      if (req.query.status === 'pending') {
        conditions.push(`s.status NOT IN ('completed', 'cancelled', 'rescheduled')`);
      } else if (req.query.status === 'review_queue') {
        conditions.push(`s.status IN ('in_review', 'ready_for_review')`);
      } else if (req.query.status && ALLOWED_STATUSES.includes(req.query.status)) {
        conditions.push(`s.status = ?`);
        params.push(req.query.status);
      }

      const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
      if (rawDate === 'today') {
        conditions.push(`date(s.created_at, 'localtime') = date('now', 'localtime')`);
      } else if (rawDate === 'yesterday') {
        conditions.push(`date(s.created_at, 'localtime') = date('now', 'localtime', '-1 day')`);
      } else if (rawDate === 'last_7_days' || rawDate === '7days') {
        conditions.push(`date(s.created_at, 'localtime') >= date('now', 'localtime', '-6 days')`);
        conditions.push(`date(s.created_at, 'localtime') <= date('now', 'localtime')`);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
        conditions.push(`date(s.created_at, 'localtime') = ?`);
        params.push(rawDate);
      } else if (rawDate !== 'all') {
        if (req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from)) {
          conditions.push(`date(s.created_at, 'localtime') >= ?`);
          params.push(req.query.from);
        }
        if (req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) {
          conditions.push(`date(s.created_at, 'localtime') <= ?`);
          params.push(req.query.to);
        }
      }
      if (req.query.q) {
        const like = `%${cleanText(req.query.q, 100)}%`;
        conditions.push(`(p.full_name LIKE ? OR p.phone LIKE ? OR p.patient_code LIKE ? OR s.accession_number LIKE ? OR s.study_name LIKE ? OR s.report_text LIKE ?)`);
        params.push(like, like, like, like, like, like);
      }
      // Doctor queue must never show cancelled or rescheduled (next-day) studies,
      // and enforces provider queue privacy (never exposing another doctor's assigned cases).
      if (req.user && req.user.role === 'doctor') {
        conditions.push(`s.status NOT IN ('cancelled', 'rescheduled')`);
      }
      const readScope = await studyProviderScope(req.user);
      const effectiveScope = readScope && (readScope.strict || req.query.assigned_only === '1')
        ? { ...readScope, strict: true }
        : readScope;
      if (effectiveScope) {
        const scoped = providerScopeSql(effectiveScope, 's');
        conditions.push(scoped.sql);
        params.push(...scoped.params);
      } else if (req.query.performing_provider_id) {
        const provId = parsePositiveId(req.query.performing_provider_id);
        if (provId) {
          conditions.push(`COALESCE(s.performing_provider_id, s.assigned_doctor_id) = ?`);
          params.push(provId);
        }
      }

      // Visit aggregates follow the same provider policy as the outer row filter
      // (doctor callers only see sibling names/ids of visits they may read).
      // Their bind parameters precede the WHERE parameters in the SQL text.
      const visitAggScope = providerScopeSql(effectiveScope, 'sv');
      const visitAggSql = visitAggScope.sql ? ` AND ${visitAggScope.sql}` : '';
      const visitAggParams = [...visitAggScope.params, ...visitAggScope.params, ...visitAggScope.params];
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await db.all(
        `SELECT s.*,
                EXISTS(SELECT 1 FROM report_deliveries d WHERE d.study_id=s.id AND d.sent_to='patient') AS delivered_to_patient,
                EXISTS(SELECT 1 FROM report_deliveries d WHERE d.study_id=s.id AND d.sent_to='doctor') AS delivered_to_doctor,
                p.patient_code,
                p.full_name,
                p.age,
                p.gender,
                p.phone,
                p.referring_doctor,
                doc.full_name AS assigned_doctor_name,
                doc.username AS assigned_doctor_username,
                doc.full_name AS performing_provider_name,
                ce.name AS contracted_entity_name,
                ce.entity_type AS contracted_entity_type,
                pp.package_code,
                pp.package_name,
                pp.total_sessions AS package_total_sessions,
                pp.used_sessions AS package_used_sessions,
                pp.remaining_sessions AS package_remaining_sessions,
                pp.remaining_amount AS package_remaining_amount,
                (SELECT COUNT(*) FROM studies s2 WHERE s2.patient_id = s.patient_id) AS patient_study_count,
                (SELECT COUNT(*) FROM approval_requests ar WHERE ar.study_id = s.id AND ar.status = 'pending') AS pending_approvals_count,
                (SELECT COUNT(*) FROM studies sv WHERE COALESCE(sv.visit_id, sv.id) = COALESCE(s.visit_id, s.id) AND sv.status <> 'cancelled'${visitAggSql}) AS visit_study_count,
                (SELECT group_concat(sv.study_name, ' · ') FROM studies sv WHERE COALESCE(sv.visit_id, sv.id) = COALESCE(s.visit_id, s.id) AND sv.status <> 'cancelled'${visitAggSql}) AS visit_study_names,
                (SELECT group_concat(sv.id, ',') FROM studies sv WHERE COALESCE(sv.visit_id, sv.id) = COALESCE(s.visit_id, s.id) AND sv.status <> 'cancelled'${visitAggSql}) AS visit_study_ids
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = COALESCE(s.performing_provider_id, s.assigned_doctor_id)
         LEFT JOIN contracted_entities ce ON ce.id = s.contracted_entity_id
         LEFT JOIN physio_packages pp ON pp.id = s.package_id
         ${whereClause}
         ORDER BY s.id DESC
         LIMIT 500`,
        [...visitAggParams, ...params]
      );
      res.json(rows.map(attachStudyFolderMeta));
    } catch (err) {
      console.error('GET /api/studies error:', err);
      res.status(500).json({ error: 'حدث خطأ أثناء جلب قائمة الفحوصات.' });
    }
  });

  app.get('/api/studies/:id', requireAuth, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

      const row = await db.get(
        `SELECT s.*,
                EXISTS(SELECT 1 FROM report_deliveries d WHERE d.study_id=s.id AND d.sent_to='patient') AS delivered_to_patient,
                EXISTS(SELECT 1 FROM report_deliveries d WHERE d.study_id=s.id AND d.sent_to='doctor') AS delivered_to_doctor,
                p.patient_code,
                p.full_name,
                p.age,
                p.gender,
                p.phone,
                p.referring_doctor,
                doc.full_name AS assigned_doctor_name,
                doc.username AS assigned_doctor_username,
                doc.full_name AS performing_provider_name,
                ce.name AS contracted_entity_name,
                ce.entity_type AS contracted_entity_type,
                pp.package_code,
                pp.package_name,
                pp.total_sessions AS package_total_sessions,
                pp.used_sessions AS package_used_sessions,
                pp.remaining_sessions AS package_remaining_sessions,
                pp.remaining_amount AS package_remaining_amount,
                (SELECT COUNT(*) FROM studies s2 WHERE s2.patient_id = s.patient_id) AS patient_study_count
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = COALESCE(s.performing_provider_id, s.assigned_doctor_id)
         LEFT JOIN contracted_entities ce ON ce.id = s.contracted_entity_id
         LEFT JOIN physio_packages pp ON pp.id = s.package_id
         WHERE s.id = ?`,
        [id]
      );
      if (!row) return res.status(404).json({ error: 'الفحص غير موجود.' });
      // Same provider-privacy rule as the worklist: a doctor may only open their
      // own cases (plus unassigned ones unless strict privacy is on).
      const readScope = await studyProviderScope(req.user);
      if (!providerScopeAllows(readScope, row)) {
        return res.status(403).json({ error: 'هذه الحالة مسندة لطبيب/أخصائي آخر.', code: 'PROVIDER_PRIVACY_LOCKED' });
      }
      // Every item of the same visit (Visit / Order) for tabs + Job Order receipt.
      // Scope rule: non-cancelled siblings only — the same set the worklist
      // aggregates report — and for doctors only siblings within their provider
      // scope (amounts included), so visit_totals never leaks another provider.
      const visitAnchorId = row.visit_id || row.id;
      const siblingScope = providerScopeSql(readScope, 's');
      const siblingScopeSql = siblingScope.sql ? ` AND ${siblingScope.sql}` : '';
      const visitItems = await db.all(
        `SELECT s.id, s.accession_number, s.modality, s.study_name, s.price, s.original_price, s.discount_amount,
                s.paid_amount, s.remaining_amount, s.payment_method, s.status, s.visit_id, s.created_at,
                s.receptionist_name, s.receipt_printed_count
         FROM studies s
         WHERE COALESCE(s.visit_id, s.id) = ?
           AND s.status <> 'cancelled'${siblingScopeSql}
         ORDER BY s.id ASC`,
        [visitAnchorId, ...siblingScope.params]
      );
      const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
      const visitTotals = {
        count: visitItems.length,
        original_price: round2(visitItems.reduce((acc, it) => acc + (Number(it.original_price) > 0 ? Number(it.original_price) : Number(it.price) || 0), 0)),
        discount_amount: round2(visitItems.reduce((acc, it) => acc + (Number(it.discount_amount) || 0), 0)),
        price: round2(visitItems.reduce((acc, it) => acc + (Number(it.price) || 0), 0)),
        paid_amount: round2(visitItems.reduce((acc, it) => acc + (Number(it.paid_amount) || 0), 0)),
        remaining_amount: round2(visitItems.reduce((acc, it) => acc + (Number(it.remaining_amount) || 0), 0))
      };
      // Every reprint of any sibling must show the SAME original Visit/Order
      // accession: resolve the visit anchor itself (never the reprinting row).
      let visitAccessionNumber = row.accession_number;
      if (visitAnchorId !== row.id) {
        const anchor = await db.get(
          `SELECT accession_number, performing_provider_id, assigned_doctor_id FROM studies WHERE id = ?`,
          [visitAnchorId]
        );
        if (anchor && providerScopeAllows(readScope, anchor)) visitAccessionNumber = anchor.accession_number;
        else if (visitItems.length) visitAccessionNumber = visitItems[0].accession_number;
      }
      res.json({
        ...attachStudyFolderMeta(row),
        visit_items: visitItems,
        visit_totals: visitTotals,
        visit_accession_number: visitAccessionNumber
      });
    } catch (err) {
      console.error('GET /api/studies/:id error:', err);
      res.status(500).json({ error: 'تعذر جلب تفاصيل الفحص.' });
    }
  });

  app.post('/api/studies', requireRoles('reception', 'admin'), async (req, res) => {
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
      // ── Multi-item visit registration (Visit / Order) ─────────────────────
      // A single save can register several studies/services for one patient in
      // one visit. Legacy single-item bodies (no `items` array) are wrapped into
      // a one-element list and behave exactly as before.
      const rawItems = Array.isArray(req.body.items) && req.body.items.length
        ? req.body.items
        : [req.body];
      if (rawItems.length > 20) {
        return res.status(400).json({ error: 'عدد عناصر الزيارة يتجاوز الحد المسموح (20 عنصر كحد أقصى).' });
      }
      const validatedItems = [];
      for (let itemIndex = 0; itemIndex < rawItems.length; itemIndex += 1) {
        const itemBody = rawItems[itemIndex];
        if (!itemBody || typeof itemBody !== 'object' || Array.isArray(itemBody)) {
          return res.status(400).json({ error: 'بيانات عنصر الزيارة غير صالحة.' });
        }
        validatedItems.push(validateVisitItem(itemBody, licenseState, {
          requireExplicitOriginalPrice: Array.isArray(req.body.items) && req.body.items.length > 0 && itemIndex > 0
        }));
      }
      const rawEntityId = req.body.contracted_entity_id !== undefined && req.body.contracted_entity_id !== '' && req.body.contracted_entity_id !== null
        ? parsePositiveId(req.body.contracted_entity_id)
        : null;
      if (req.body.contracted_entity_id && !rawEntityId) {
        return res.status(400).json({ error: 'معرّف الجهة المتعاقدة غير صالح.' });
      }
      const debtor_type = rawEntityId
        ? 'entity'
        : (req.body.debtor_type === 'entity' ? 'entity' : 'patient');
      if (debtor_type === 'entity' && !rawEntityId) {
        return res.status(400).json({ error: 'يرجى اختيار الجهة المتعاقدة عند تسجيل مديونية على شركة أو طبيب.' });
      }

      const rawProviderInput = req.body.performing_provider_id !== undefined && req.body.performing_provider_id !== '' && req.body.performing_provider_id !== null
        ? req.body.performing_provider_id
        : (req.body.assigned_doctor_id !== undefined && req.body.assigned_doctor_id !== '' && req.body.assigned_doctor_id !== null ? req.body.assigned_doctor_id : null);
      const performingProviderId = rawProviderInput !== null ? parsePositiveId(rawProviderInput) : null;
      if (rawProviderInput !== null && !performingProviderId) {
        return res.status(400).json({ error: 'معرّف القائم بالخدمة غير صالح.' });
      }

      const toggles = await getEffectiveFeatureToggles();
      if (toggles.require_performing_provider && !performingProviderId) {
        return res.status(400).json({ error: 'يجب تحديد القائم بالخدمة (الطبيب / الأخصائي) قبل حفظ الزيارة.', code: 'PERFORMING_PROVIDER_REQUIRED' });
      }

      const receptionistName = cleanText(req.user.full_name || req.user.username || '', 120);

      const { visitRows, todayCountRow } = await db.withTransaction(async tx => {
        if (rawEntityId) {
          const entityExists = await tx.get(`SELECT id FROM contracted_entities WHERE id = ?`, [rawEntityId]);
          if (!entityExists) throw financeError(404, 'الجهة المتعاقدة غير موجودة.');
        }
        if (performingProviderId) {
          const provRow = await tx.get(`SELECT id FROM users WHERE id = ? AND role = 'doctor' AND is_active = 1`, [performingProviderId]);
          if (!provRow) throw financeError(400, 'القائم بالخدمة المختار غير موجود أو حسابه معطّل.');
        }
        let patientId = req.body.patient_id ? parsePositiveId(req.body.patient_id) : null;
        if (req.body.patient_id && !patientId) {
          throw financeError(400, 'معرّف المريض غير صالح.');
        }

        if (patientId) {
          const existingPatient = await tx.get(`SELECT * FROM patients WHERE id = ?`, [patientId]);
          if (!existingPatient) {
            throw financeError(404, 'المريض المحدد غير موجود في قاعدة البيانات.');
          }
          // Update referring_doctor or phone if supplied with visit
          const updatedDoc = req.body.referring_doctor !== undefined
            ? cleanText(req.body.referring_doctor, 120)
            : existingPatient.referring_doctor;
          const updatedPhone = req.body.phone !== undefined && cleanText(req.body.phone, 40)
            ? cleanText(req.body.phone, 40)
            : existingPatient.phone;
          const providedEnglish = req.body.english_name !== undefined ? cleanText(req.body.english_name, 150) : '';
          const updatedEnglish = providedEnglish || existingPatient.english_name || '';
          await tx.run(
            `UPDATE patients SET referring_doctor = ?, phone = ?, english_name = ? WHERE id = ?`,
            [updatedDoc, updatedPhone, updatedEnglish, patientId]
          );
          if (providedEnglish) {
            await db.learnTransliterationOverrides(existingPatient.full_name, providedEnglish, tx);
          }
        } else {
          const full_name = cleanText(req.body.full_name || req.body.patient_name, 150);
          if (!full_name) {
            throw financeError(400, 'اسم المريض مطلوب لتسجيل حالة جديدة.');
          }
          const ageRaw = req.body.age ?? req.body.patient_age;
          let age = null;
          if (ageRaw !== undefined && ageRaw !== null && ageRaw !== '') {
            const parsedAge = parseInt(ageRaw, 10);
            if (Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 150) {
              throw financeError(400, 'السن غير صالح.');
            }
            age = parsedAge;
          }
          const genderRaw = req.body.gender || req.body.patient_gender;
          const gender = genderRaw === 'أنثى' ? 'أنثى' : 'ذكر';
          const phone = cleanText(req.body.phone, 40);
          const referring_doctor = cleanText(req.body.referring_doctor, 120);
          const rawEnglishName = req.body.english_name !== undefined ? cleanText(req.body.english_name, 150) : '';
          const overridesMap = await db.getTransliterationOverridesMap(tx);
          const english_name = rawEnglishName || formatDisplayEnglishName(full_name, overridesMap);
          const patient_code = await db.generatePatientCode(tx);

          const patResult = await tx.run(
            `INSERT INTO patients (patient_code, full_name, english_name, age, gender, phone, referring_doctor)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [patient_code, full_name, english_name, age, gender, phone, referring_doctor]
          );
          if (rawEnglishName) {
            await db.learnTransliterationOverrides(full_name, rawEnglishName, tx);
          }
          patientId = patResult.lastID;
        }

        // Insert every item of the visit; the first row is the visit anchor and
        // its id becomes visit_id for ALL rows of this visit (including itself).
        let anchorId = null;
        for (const item of validatedItems) {
          let resolvedPresetId = null;
          if (item.preset_id) {
            const pRow = await tx.get(`SELECT id FROM exam_presets WHERE id = ?`, [item.preset_id]);
            if (pRow) resolvedPresetId = pRow.id;
          } else {
            const matchedPreset = await tx.get(
              `SELECT id FROM exam_presets WHERE modality = ? AND study_name = ? COLLATE NOCASE ORDER BY id ASC LIMIT 1`,
              [item.modality, item.study_name]
            );
            if (matchedPreset) resolvedPresetId = matchedPreset.id;
          }

          const accession_number = await db.generateAccessionNumber(tx);
          const studyResult = await tx.run(
            `INSERT INTO studies (
              accession_number, patient_id, modality, study_name, price, total_amount, original_price, discount_amount, paid_amount,
              remaining_amount, debtor_type, contracted_entity_id, payment_method, status, report_text, clinical_data_json, technician_notes,
              collected_by, assigned_doctor_id, performing_provider_id, preset_id, visit_id, receptionist_name, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', '', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              accession_number,
              patientId,
              item.modality,
              item.study_name,
              item.price,
              item.total_amount,
              item.original_price,
              item.discount_amount,
              item.paid_amount,
              item.remaining_amount,
              debtor_type,
              rawEntityId,
              item.payment_method,
              item.clinical_data_json,
              item.technician_notes,
              item.paid_amount > 0 ? req.user.id : null,
              performingProviderId,
              performingProviderId,
              resolvedPresetId,
              anchorId,
              receptionistName,
              req.user.id
            ]
          );
          if (anchorId === null) {
            anchorId = studyResult.lastID;
            await tx.run(`UPDATE studies SET visit_id = id WHERE id = ?`, [anchorId]);
          }
          await logStudyTransition(tx, { id: studyResult.lastID, status: null }, req.user, 'waiting', 'register');

          const generatedStudyUid = studyInstanceUidFor({
            id: studyResult.lastID,
            accession_number
          });
          await tx.run(
            `UPDATE studies SET study_instance_uid = ? WHERE id = ?`,
            [generatedStudyUid, studyResult.lastID]
          );
        }

        const visitRows = await tx.all(
          `SELECT s.*,
                  p.patient_code,
                  p.full_name,
                  p.english_name,
                  p.age,
                  p.gender,
                  p.phone,
                  p.referring_doctor,
                  doc.full_name AS assigned_doctor_name,
                  doc.username AS assigned_doctor_username,
                  doc.full_name AS performing_provider_name,
                  ce.name AS contracted_entity_name,
                  ce.entity_type AS contracted_entity_type
           FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           LEFT JOIN users doc ON doc.id = COALESCE(s.performing_provider_id, s.assigned_doctor_id)
           LEFT JOIN contracted_entities ce ON ce.id = s.contracted_entity_id
           WHERE COALESCE(s.visit_id, s.id) = ?
           ORDER BY s.id ASC`,
          [anchorId]
        );
        const createdStudy = visitRows[0];

        const todayCountRow = await tx.get(
          `SELECT COUNT(*) AS queue_number FROM studies WHERE date(created_at, 'localtime') = date('now', 'localtime') AND id <= ?`,
          [anchorId]
        );

        return { createdStudy, visitRows, todayCountRow };
      });

      // Auto-save the referring (treating) doctor into the contacts table so the
      // name appears in the reception autocomplete list for future cases.
      const referringDoctorForContact = cleanText(req.body.referring_doctor, 120);
      if (referringDoctorForContact) {
        try {
          await db.run(
            `INSERT INTO referring_doctor_contacts (doctor_name, whatsapp_phone, updated_at)
             VALUES (?, '', CURRENT_TIMESTAMP)
             ON CONFLICT(doctor_name) DO UPDATE SET updated_at = CURRENT_TIMESTAMP`,
            [referringDoctorForContact]
          );
        } catch (err) { console.warn('Referring doctor autocomplete update failed:', err.message); }
      }

      for (const row of visitRows) {
        try {
          ensureStudyUploadDir(row.patient_id, row.id);
        } catch (err) {
          console.warn('Study folder creation will be retried when accessed:', err.message);
        }
      }
      void db.recordSystemClockActivity();

      // Automatic DICOM Modality Worklist (MWL) push to Orthanc PACS for CT, MRI, X-Ray, US
      // Strictly gated by active facility_mode (radiology or polyclinic only) and non-blocking on failure.
      const pacsCfg = pacsService.getConfig();
      const activeMode = String(licenseState.facility_mode || 'radiology').toLowerCase();
      const pacsModeEligible = activeMode === 'radiology' || activeMode === 'polyclinic';
      for (const row of visitRows) {
        if (
          pacsModeEligible &&
          licenseState.capabilities.pacs &&
          RADIOLOGY_MODALITIES.includes(row.modality) &&
          (pacsCfg.orthancUrl || pacsCfg.mwlDir)
        ) {
          try {
            const settings = await db.getCenterSettings();
            const mwlResult = await pacsService.pushModalityWorklist(row, settings);
            if (mwlResult.pushed) {
              await db.run(
                `UPDATE studies SET pacs_status = 'mwl_pushed', worklist_sync_status = 'synced', mwl_pushed_at = CURRENT_TIMESTAMP WHERE id = ?`,
                [row.id]
              );
              row.pacs_status = 'mwl_pushed';
              row.worklist_sync_status = 'synced';
            } else {
              await db.run(
                `UPDATE studies SET pacs_status = 'mwl_failed', worklist_sync_status = 'pending', worklist_retry_count = 0 WHERE id = ?`,
                [row.id]
              );
              row.pacs_status = 'mwl_failed';
              row.worklist_sync_status = 'pending';
            }
          } catch (mwlErr) {
            console.warn(`Automatic MWL push queued for retry for study #${row.id}:`, mwlErr.message);
            await db.run(
              `UPDATE studies SET pacs_status = 'mwl_failed', worklist_sync_status = 'pending', worklist_retry_count = 0 WHERE id = ?`,
              [row.id]
            ).catch(() => {});
            row.pacs_status = 'mwl_failed';
            row.worklist_sync_status = 'pending';
          }
        } else {
          row.worklist_sync_status = 'not_applicable';
        }
      }

      const enrichedVisitItems = visitRows.map((row) => attachStudyFolderMeta(row));
      const enriched = enrichedVisitItems[0];

      const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
      const visitTotals = {
        count: enrichedVisitItems.length,
        original_price: round2(validatedItems.reduce((acc, it) => acc + it.original_price, 0)),
        discount_amount: round2(validatedItems.reduce((acc, it) => acc + it.discount_amount, 0)),
        price: round2(validatedItems.reduce((acc, it) => acc + it.price, 0)),
        paid_amount: round2(validatedItems.reduce((acc, it) => acc + it.paid_amount, 0)),
        remaining_amount: round2(validatedItems.reduce((acc, it) => acc + it.remaining_amount, 0))
      };

      broadcastEvent('study:created', {
        study_id: enriched.id,
        accession_number: enriched.accession_number,
        full_name: enriched.full_name,
        modality: enriched.modality,
        study_name: enriched.study_name,
        visit_id: enriched.visit_id,
        visit_item_count: enrichedVisitItems.length
      });

      res.status(201).json({
        ...enriched,
        queue_number: todayCountRow ? todayCountRow.queue_number : 1,
        // Visit / Order level payload: unified id + every item of the visit.
        visit_id: enriched.visit_id || enriched.id,
        visit_accession_number: enriched.accession_number,
        items: enrichedVisitItems,
        visit_totals: visitTotals,
        message: 'تم تسجيل الحالة وإنشاء مجلد المريض الموحد بنجاح.'
      });
    } catch (err) {
      console.error('POST /api/studies error:', err);
      financeFail(res, err, 'حدث خطأ أثناء تسجيل الحالة.');
    }
  });

  async function updateStudyMetadata(req, res) {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

      await db.withTransaction(async tx => {
        const existing = await tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
        if (!existing) throw financeError(404,'الفحص غير موجود.');
        if (req.body.status !== undefined) {
          const target = typeof req.body.status === 'string' ? req.body.status.slice(0, 80) : '';
          throw Object.assign(financeError(existing.status === 'cancelled' ? 409 : 403, 'غيّر الحالة عبر الإجراء المخصص فقط.'), {
            transition: { studyId: id, oldStatus: existing.status, target, workflow: 'update' }
          });
        }

        const technicianNotes = req.body.technician_notes !== undefined
          ? cleanText(req.body.technician_notes, 500) : existing.technician_notes;
        if (technicianNotes !== existing.technician_notes) {
          await tx.run('UPDATE studies SET technician_notes = ? WHERE id = ?', [technicianNotes, id]);
          await logStudyEdit(tx, { studyId: id, oldValues: { technician_notes: existing.technician_notes },
            newValues: { technician_notes: technicianNotes }, reason: 'تعديل ملاحظات الفني',
            actorId: req.user.id, actorRole: req.user.role,
            authorization: { method: 'ordinary_metadata', manager_id: null } });
        }

      });

      const updated = await db.get(
        `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = s.assigned_doctor_id
         WHERE s.id = ?`,
        [id]
      );
      const enriched = attachStudyFolderMeta(updated);
      broadcastEvent('study:updated', {
        study_id: enriched.id,
        status: enriched.status,
        accession_number: enriched.accession_number,
        full_name: enriched.full_name,
        modality: enriched.modality,
        study_name: enriched.study_name
      });
      res.json(enriched);
    } catch (err) {
      await logRejectedTransition(req.user, err);
      console.error('PUT /api/studies/:id error:', err);
      financeFail(res, err, 'تعذر تحديث بيانات الفحص.');
    }
  }

  for (const method of ['put', 'patch']) {
    app[method]('/api/studies/:id', requireAuth,
      requireStudyWorkflowRole('update', req => req.body?.status, 'reception', 'admin'),
      authorizeStudyEdit('general'), updateStudyMetadata);
  }

  app.put('/api/studies/:id/status', requireAuth, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

      const status = req.body.status;
      const updated = await db.withTransaction(async tx => {
        const existing = await tx.get('SELECT * FROM studies WHERE id = ?', [id]);
        if (!existing) throw financeError(404, 'الفحص غير موجود.');
        const denied = checkStudyTransition(existing, req.user, 'status', status);
        if (denied) throw denied;
        await tx.run('UPDATE studies SET status = ? WHERE id = ?', [status, id]);
        if (existing.status !== status) await logStudyTransition(tx, existing, req.user, status, 'status');
        return tx.get(`SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
         FROM studies s INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = s.assigned_doctor_id WHERE s.id = ?`, [id]);
      });
      const enriched = attachStudyFolderMeta(updated);

      if (status === 'ready_for_review') {
        broadcastEvent('study:ready_for_review', {
          study_id: enriched.id,
          accession_number: enriched.accession_number,
          full_name: enriched.full_name,
          modality: enriched.modality,
          study_name: enriched.study_name,
          image_count: enriched.image_count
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
        message: status === 'ready_for_review'
          ? 'تم إرسال تنبيه فوري للطبيب ونقل الحالة لأعلى قائمة المراجعة.'
          : 'تم تحديث حالة الفحص بنجاح.'
      });
    } catch (err) {
      await logRejectedTransition(req.user, err);
      console.error('PUT /api/studies/:id/status error:', err);
      financeFail(res, err, 'تعذر تحديث حالة الفحص.');
    }
  });

  // Direct Reception -> Doctor / Specialist Routing with Real-Time SSE Alert
  app.post('/api/studies/:id/send-to-doctor', requireAuth, requireStudyWorkflowRole('send', 'in_review', 'reception', 'admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

      const updated = await db.withTransaction(async tx => {
        const existing = await tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
        if (!existing) throw financeError(404, 'الفحص غير موجود.');
        const denied = checkStudyTransition(existing, req.user, 'send', 'in_review');
        if (denied) throw denied;

        let assignedDoctorId = null;
        const requestedDoctorRaw = req.body ? req.body.assigned_doctor_id : undefined;

        if (requestedDoctorRaw !== undefined && requestedDoctorRaw !== null && requestedDoctorRaw !== '') {
          const parsedDocId = parsePositiveId(requestedDoctorRaw);
          if (!parsedDocId) {
            throw financeError(400, 'معرّف الطبيب/الأخصائي غير صالح.');
          }
          const docRow = await tx.get(
            `SELECT id, full_name FROM users WHERE id = ? AND role = 'doctor' AND is_active = 1`,
            [parsedDocId]
          );
          if (!docRow) {
            throw financeError(400, 'الطبيب/الأخصائي المختار غير موجود أو حسابه معطّل.');
          }
          assignedDoctorId = docRow.id;
        } else {
          const activeDoctors = await tx.all(
            `SELECT id, full_name FROM users WHERE role = 'doctor' AND is_active = 1 ORDER BY id ASC`
          );
          if (activeDoctors.length > 0) {
            const currentMatch = existing.assigned_doctor_id
              ? activeDoctors.find((d) => d.id === existing.assigned_doctor_id)
              : null;
            assignedDoctorId = currentMatch ? currentMatch.id : activeDoctors[0].id;
          }
        }

        await tx.run(
          `UPDATE studies
           SET status = 'in_review',
               assigned_doctor_id = ?,
               performing_provider_id = ?,
               sent_to_doctor_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [assignedDoctorId, assignedDoctorId, id]
        );

        if (existing.status !== 'in_review') await logStudyTransition(tx, existing, req.user, 'in_review', 'send');
        return tx.get(
          `SELECT s.*,
                  p.patient_code,
                  p.full_name,
                  p.english_name,
                  p.age,
                  p.gender,
                  p.phone,
                  p.referring_doctor,
                  doc.full_name AS assigned_doctor_name,
                  doc.username AS assigned_doctor_username,
                  doc.full_name AS performing_provider_name,
                  (SELECT COUNT(*) FROM studies s2 WHERE s2.patient_id = s.patient_id) AS patient_study_count
           FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           LEFT JOIN users doc ON doc.id = COALESCE(s.performing_provider_id, s.assigned_doctor_id)
           WHERE s.id = ?`,
          [id]
        );
      });
      const enriched = attachStudyFolderMeta(updated);

      broadcastEvent('study:sent_to_doctor', {
        study_id: enriched.id,
        accession_number: enriched.accession_number,
        patient_code: enriched.patient_code,
        full_name: enriched.full_name,
        modality: enriched.modality,
        study_name: enriched.study_name,
        image_count: enriched.image_count,
        status: enriched.status,
        assigned_doctor_id: enriched.assigned_doctor_id,
        assigned_doctor_name: enriched.assigned_doctor_name || '',
        sent_to_doctor_at: enriched.sent_to_doctor_at
      });

      const recipientLabel = enriched.assigned_doctor_name ? ` (${enriched.assigned_doctor_name})` : '';
      res.json({
        ...enriched,
        message: `تم إرسال الحالة بنجاح إلى${recipientLabel || ' الطبيب المختص'} وتثبيتها أعلى قائمة المراجعة.`
      });
    } catch (err) {
      await logRejectedTransition(req.user, err);
      console.error('POST /api/studies/:id/send-to-doctor error:', err);
      financeFail(res, err, 'تعذر إرسال الحالة للطبيب/الأخصائي حالياً.');
    }
  });

  app.post('/api/studies/:id/receipt-printed', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });
      const scope = req.body && req.body.scope === 'study' ? 'study' : 'visit';
      const printedTotalRaw = req.body ? req.body.printed_visit_total : undefined;
      const printedTotal = printedTotalRaw !== undefined && printedTotalRaw !== null && printedTotalRaw !== ''
        ? Number(printedTotalRaw)
        : null;

      const out = await db.withTransaction(async (tx) => {
        const existing = await tx.get(`SELECT id, visit_id, price, receipt_printed_count, receipt_printed_at FROM studies WHERE id = ?`, [id]);
        if (!existing) throw financeError(404, 'الفحص غير موجود.');
        const nextCount = (Number(existing.receipt_printed_count) || 0) + 1;
        const visitAnchorId = existing.visit_id || existing.id;
        // The Job Order receipt covers the WHOLE visit: printing it locks every
        // item of the visit (price/discount edits) exactly like a single one.
        // A thermal single-study receipt only locks the study it printed.
        if (scope === 'study') {
          await tx.run(
            `UPDATE studies
             SET receipt_printed_count = receipt_printed_count + 1,
                 receipt_printed_at = COALESCE(receipt_printed_at, CURRENT_TIMESTAMP),
                 receipt_printed_by = COALESCE(receipt_printed_by, ?)
             WHERE id = ?`,
            [req.user.id, id]
          );
        } else {
          await tx.run(
            `UPDATE studies
             SET receipt_printed_count = receipt_printed_count + 1,
                 receipt_printed_at = COALESCE(receipt_printed_at, CURRENT_TIMESTAMP),
                 receipt_printed_by = COALESCE(receipt_printed_by, ?)
             WHERE COALESCE(visit_id, id) = ?`,
            [req.user.id, visitAnchorId]
          );
        }
        // Validate the version the paper was generated from: any authorized
        // edit that landed between preview and recording makes the printed
        // copy stale (the lock still applies — paper exists).
        let stalePrint = false;
        if (printedTotal !== null && Number.isFinite(printedTotal)) {
          const currentTotal = scope === 'study'
            ? Number(existing.price) || 0
            : Number((await tx.get(
                `SELECT COALESCE(SUM(price), 0) AS total FROM studies WHERE COALESCE(visit_id, id) = ? AND status <> 'cancelled'`,
                [visitAnchorId]
              )).total) || 0;
          stalePrint = Math.round(printedTotal * 100) !== Math.round(currentTotal * 100);
        }
        await db.createAuditLog({
          study_id: id,
          action_type: 'edit',
          old_values: JSON.stringify({ receipt_printed_count: existing.receipt_printed_count || 0 }),
          new_values: JSON.stringify({ receipt_printed_count: nextCount, printed_by: req.user.id, scope, ...(stalePrint ? { stale_print: true } : {}) }),
          reason: 'receipt_printed',
          changed_by: req.user.id,
          approved_by: null
        }, tx);
        const row = await tx.get(
          `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                  doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username,
                  doc.full_name AS performing_provider_name,
                  ce.name AS contracted_entity_name, ce.entity_type AS contracted_entity_type
           FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           LEFT JOIN users doc ON doc.id = COALESCE(s.performing_provider_id, s.assigned_doctor_id)
           LEFT JOIN contracted_entities ce ON ce.id = s.contracted_entity_id
           WHERE s.id = ?`,
          [id]
        );
        return { row, stalePrint };
      });
      const enriched = attachStudyFolderMeta(out.row);
      broadcastEvent('study:updated', { study_id: id, receipt_locked: true, receipt_printed_count: enriched.receipt_printed_count });
      res.json({ study: enriched, receipt_printed_count: enriched.receipt_printed_count, receipt_locked: true, stale_print: out.stalePrint });
    } catch (err) {
      financeFail(res, err, 'تعذر تسجيل طباعة الإيصال.');
    }
  });

  app.delete('/api/studies/:id', requireAuth, enforceReceiptLockForNonAdmin('delete'), requireManagerPin, studyMutationLock, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

      const existing = await db.get(`SELECT id, patient_id, visit_id, status, price, paid_amount, remaining_amount, payment_method FROM studies WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'الفحص غير موجود.' });

      // The visit anchor carries the original Visit/Order accession that every
      // sibling reprint prints. Deleting it while siblings survive would give
      // the same visit two different printed order numbers — delete the
      // siblings first (each survivor stays deletable), then the anchor.
      if (!existing.visit_id || Number(existing.visit_id) === id) {
        const survivors = await db.get('SELECT COUNT(*) AS n FROM studies WHERE visit_id = ? AND id <> ?', [id, id]);
        if (Number(survivors && survivors.n) > 0) {
          return res.status(409).json({
            error: 'لا يمكن حذف درج الزيارة الأساسي قبل حذف بقية عناصر الزيارة؛ احذف العناصر الأخرى أولاً للحفاظ على رقم الزيارة الأصلي.',
            code: 'VISIT_ANCHOR_LOCKED'
          });
        }
      }

      await db.withTransaction(async (tx) => {
        await assertReceiptLockUnlockedInTx(tx, id, req.user, true);
        // Notes belonging to this examination SURVIVE its deletion (they are
        // retained clinical content). Before the row goes, record that they were
        // owned by it: the foreign key is ON DELETE SET NULL, so without this a
        // linked note would silently become a standalone note and be scoped by
        // its author-supplied label. Stamping the owner here keeps the note bound
        // to an authority that no longer exists — which the read and write rules
        // both treat as DENIED, never as unrestricted.
        await tx.run(
          `UPDATE patient_clinical_notes
           SET owner_study_id = COALESCE(owner_study_id, study_id),
               owner_department = CASE
                 WHEN owner_department <> '' THEN owner_department
                 ELSE department
               END
           WHERE study_id = ?`,
          [id]
        );
        await tx.run(`DELETE FROM studies WHERE id = ?`, [id]);
        await db.createAuditLog({
          study_id: null, action_type: 'delete',
          old_values: JSON.stringify({ study_id: id, status: existing.status, price: existing.price, paid_amount: existing.paid_amount, remaining_amount: existing.remaining_amount, payment_method: existing.payment_method }),
          new_values: '{}',
          reason: cleanText(req.body.reason, 500) || 'حذف فحص',
          changed_by: req.user.id,
          approved_by: req.user.role === 'admin' ? null : req.user.id
        }, tx);
      });
      removeStudyUploadDir(existing.patient_id, existing.id);
      broadcastEvent('study:deleted', { study_id: id });
      res.json({ message: 'تم حذف الفحص ومجلد الصور الخاص به بنجاح.' });
    } catch (err) {
      console.error('DELETE /api/studies/:id error:', err);
      financeFail(res, err, 'تعذر حذف الفحص.');
    }
  });

  // ─── Zero-Trust: Edit / Cancel / Reschedule / Request-change ───────────────

  // Secretary submits an edit/cancel/reschedule request for manager approval.
  // No data is changed here; the request is stored as pending.
  app.post('/api/studies/:id/request-change', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });

      const existing = await db.get(`SELECT id, paid_amount, payment_method FROM studies WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'الفحص غير موجود.' });

      const request_type = cleanText(req.body.request_type, 30).toLowerCase();
      if (!['edit', 'cancel', 'reschedule'].includes(request_type)) {
        return res.status(400).json({ error: 'نوع الطلب غير صالح (تعديل، إلغاء، تأجيل).' });
      }
      const reason = cleanText(req.body.reason, 500);
      if (!reason.trim()) {
        return res.status(400).json({ error: 'سبب الطلب مطلوب.' });
      }

      let payload = {};
      if (request_type === 'edit') {
        const detail = await db.get(`SELECT * FROM studies WHERE id = ?`, [id]);
        requireExpectedBalance(req.body);
        const computed = computeStudyFields(detail, req.body || {}, req.user.role === 'admin');
        const editableFields = ['modality', 'study_name', 'price', 'original_price', 'discount_amount', 'paid_amount', 'payment_method', 'technician_notes'];
        payload = { preconditions: {} };
        for (const field of editableFields) {
          if (req.body[field] !== undefined) {
            payload[field] = computed[field];
            payload.preconditions[field] = detail[field];
          }
        }
        // Include patient fields for the approval flow.
        const patientBody = req.body || {};
        if (patientBody.full_name !== undefined || patientBody.age !== undefined
            || patientBody.phone !== undefined || patientBody.gender !== undefined
            || patientBody.referring_doctor !== undefined) {
          payload.patient = {
            full_name: patientBody.full_name !== undefined ? cleanText(patientBody.full_name, 150) : undefined,
            age: patientBody.age !== undefined ? patientBody.age : undefined,
            phone: patientBody.phone !== undefined ? cleanText(patientBody.phone, 40) : undefined,
            gender: patientBody.gender !== undefined ? patientBody.gender : undefined,
            referring_doctor: patientBody.referring_doctor !== undefined ? cleanText(patientBody.referring_doctor, 120) : undefined
          };
        }
      } else if (request_type === 'cancel') {
        const refund = financeMoney(req.body.refund_amount, 'مبلغ الاسترداد');
        if (refund > existing.paid_amount) throw financeError(400, 'مبلغ الاسترداد غير صالح أو يتجاوز المدفوع.');
        const refundMethod = req.body.refund_payment_method === undefined ? existing.payment_method : req.body.refund_payment_method;
        if (!ALLOWED_PAYMENT_METHODS.includes(refundMethod)) throw financeError(400, 'وسيلة الاسترداد غير صالحة.');
        payload = { refund_amount: refund, refund_payment_method: refundMethod };
      } else if (request_type === 'reschedule') {
        const scheduled_date = cleanText(req.body.scheduled_date, 30);
        if (!isValidDateString(scheduled_date)) throw financeError(400, 'تاريخ التأجيل غير صالح.');
        payload = { scheduled_date };
      }

      const created = await db.createApprovalRequest({
        study_id: id,
        request_type,
        payload_json: JSON.stringify(payload),
        reason,
        requested_by: req.user.id
      });

      broadcastEvent('approval:new', {
        approval_id: created.id,
        study_id: id,
        request_type,
        reason,
        requested_by: req.user.full_name || req.user.username
      });
      res.status(201).json({ message: 'تم إرسال طلب التعديل إلى المدير للموافقة.', request: created });
    } catch (err) {
      console.error('POST /api/studies/:id/request-change error:', err);
      financeFail(res, err, 'تعذر إرسال طلب التعديل.');
    }
  });

  // A paid balance is a snapshot, not an increment. Require the caller's baseline
  // so concurrent edits cannot silently overwrite a newer collection.
  function requireExpectedBalance(body) {
    if (Object.hasOwn(body || {}, 'paid_amount') && !Object.hasOwn(body || {}, 'expected_paid_amount')) {
      throw financeError(400, 'يجب إرسال رصيد المدفوع المتوقع عند تعديله؛ حدّث البيانات أولاً.');
    }
  }

  // Execute an edit immediately. Requires manager PIN or admin role (Zero-Trust).
  app.put('/api/studies/:id/edit-details', requireAuth, enforceReceiptLockForNonAdmin('edit'), authorizeStudyEdit('protected'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });
      const reason = cleanText(req.body.reason, 500) || 'تعديل مباشر';

      await db.withTransaction(async (tx) => {
        const existing = await tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
        if (!existing) { const e = new Error('الفحص غير موجود.'); e.status = 404; throw e; }
        const is_admin = req.user && req.user.role === 'admin';
        requireExpectedBalance(req.body);
        const fields = computeStudyFields(existing, req.body || {}, is_admin);
        // Same covered set as the middleware: price / original / discount. The
        // in-transaction re-check closes the gap where a concurrent recording
        // commits after the middleware passed this request.
        const moneyChanged = Math.round((Number(fields.price) || 0) * 100) !== Math.round((Number(existing.price) || 0) * 100)
          || Math.round((Number(fields.original_price) || 0) * 100) !== Math.round((Number(existing.original_price) || 0) * 100)
          || Math.round((Number(fields.discount_amount) || 0) * 100) !== Math.round((Number(existing.discount_amount) || 0) * 100);
        await assertReceiptLockUnlockedInTx(tx, id, req.user, moneyChanged);
        const body = req.body || {};
        let nextProviderId = existing.performing_provider_id || existing.assigned_doctor_id || null;
        if (body.performing_provider_id !== undefined || body.assigned_doctor_id !== undefined) {
          const rawProv = body.performing_provider_id !== undefined ? body.performing_provider_id : body.assigned_doctor_id;
          if (rawProv === '' || rawProv === null) {
            nextProviderId = null;
          } else {
            const parsedProv = parsePositiveId(rawProv);
            if (!parsedProv) { const e = new Error('معرّف الطبيب / الأخصائي المنفذ غير صالح.'); e.status = 400; throw e; }
            const provRow = await tx.get(`SELECT id FROM users WHERE id = ? AND role IN ('doctor', 'admin')`, [parsedProv]);
            if (!provRow) { const e = new Error('الطبيب / الأخصائي المنفذ غير موجود.'); e.status = 404; throw e; }
            nextProviderId = parsedProv;
          }
        }

        // Optionally update patient (name / age / phone / gender / referring doctor).
        let patientNew = null, patientBefore = null;
        const patientOld = await tx.get(`SELECT * FROM patients WHERE id = ?`, [existing.patient_id]);
        if (patientOld) {
          const patientOldValues = {
            full_name: patientOld.full_name, age: patientOld.age, phone: patientOld.phone,
            gender: patientOld.gender, referring_doctor: patientOld.referring_doctor
          };
          patientBefore = patientOldValues;
          const patientNewValues = { ...patientOldValues };
          if (body.full_name !== undefined) {
            const fn = cleanText(body.full_name, 150);
            if (!fn) { const e = new Error('اسم المريض مطلوب.'); e.status = 400; throw e; }
            patientNewValues.full_name = fn;
          }
          if (body.age !== undefined) {
            if (body.age === '' || body.age === null) patientNewValues.age = null;
            else {
              const a = parseInt(body.age, 10);
              if (Number.isNaN(a) || a < 0 || a > 150) { const e = new Error('السن غير صالح.'); e.status = 400; throw e; }
              patientNewValues.age = a;
            }
          }
          if (body.phone !== undefined) patientNewValues.phone = cleanText(body.phone, 40);
          if (body.gender !== undefined) patientNewValues.gender = body.gender === 'أنثى' ? 'أنثى' : 'ذكر';
          if (body.referring_doctor !== undefined) patientNewValues.referring_doctor = cleanText(body.referring_doctor, 120);
          patientNew = patientNewValues;
          if (JSON.stringify(patientOldValues) !== JSON.stringify(patientNewValues)) {
            await tx.run(
              `UPDATE patients SET full_name = ?, age = ?, phone = ?, gender = ?, referring_doctor = ? WHERE id = ?`,
              [patientNewValues.full_name, patientNewValues.age, patientNewValues.phone, patientNewValues.gender, patientNewValues.referring_doctor, existing.patient_id]
            );
          }
        }

        const old_values = {
          modality: existing.modality, study_name: existing.study_name, price: existing.price,
          original_price: existing.original_price, discount_amount: existing.discount_amount,
          paid_amount: existing.paid_amount, remaining_amount: existing.remaining_amount,
          payment_method: existing.payment_method, technician_notes: existing.technician_notes,
          debtor_type: existing.debtor_type || 'patient', contracted_entity_id: existing.contracted_entity_id || null,
          patient: patientBefore
        };
        await tx.run(
          `UPDATE studies
           SET modality = ?, study_name = ?, price = ?, total_amount = ?, original_price = ?, discount_amount = ?, paid_amount = ?, remaining_amount = ?,
               payment_method = ?, technician_notes = ?, debtor_type = ?, contracted_entity_id = ?, collected_by = ?,
               performing_provider_id = ?, assigned_doctor_id = ?
           WHERE id = ?`,
          [fields.modality, fields.study_name, fields.price, fields.price, fields.original_price, fields.discount_amount, fields.paid_amount, fields.remaining_amount,
            fields.payment_method, fields.technician_notes, fields.debtor_type, fields.contracted_entity_id,
            fields.paymentChanged ? req.user.id : existing.collected_by, nextProviderId, nextProviderId, id]
        );

        await logStudyEdit(tx, {
          studyId: id, oldValues: old_values,
          newValues: { modality: fields.modality, study_name: fields.study_name, price: fields.price,
            original_price: fields.original_price, discount_amount: fields.discount_amount,
            paid_amount: fields.paid_amount, remaining_amount: fields.remaining_amount,
            payment_method: fields.payment_method, technician_notes: fields.technician_notes,
            debtor_type: fields.debtor_type, contracted_entity_id: fields.contracted_entity_id,
            performing_provider_id: nextProviderId,
            patient: patientNew },
          reason, actorId: req.user.id, actorRole: req.user.role, authorization: req.managerAuthorization
        });

        return tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
      });

      const full = await db.get(
        `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username,
                doc.full_name AS performing_provider_name,
                ce.name AS contracted_entity_name, ce.entity_type AS contracted_entity_type
         FROM studies s INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = COALESCE(s.performing_provider_id, s.assigned_doctor_id)
         LEFT JOIN contracted_entities ce ON ce.id = s.contracted_entity_id
         WHERE s.id = ?`, [id]);
      const enriched = attachStudyFolderMeta(full);
      if (pacsService && typeof pacsService.removeModalityWorklistFile === 'function') {
        void pacsService.removeModalityWorklistFile(enriched).catch(() => {});
      }
      broadcastEvent('study:updated', { study_id: enriched.id, status: enriched.status, accession_number: enriched.accession_number, full_name: enriched.full_name, modality: enriched.modality, study_name: enriched.study_name });
      res.json({ message: 'تم تعديل بيانات الفحص بنجاح.', study: enriched });
    } catch (err) {
      console.error('PUT /api/studies/:id/edit-details error:', err);
      financeFail(res, err, 'تعذر تعديل بيانات الفحص.');
    }
  });

  // Cancel/withdraw a study immediately. Requires manager PIN or admin role.
  app.post('/api/studies/:id/cancel', requireAuth, requireStudyWorkflowRole('cancel', 'cancelled', 'reception', 'admin'), requireManagerPin, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });
      const reason = cleanText(req.body.reason, 500);
      if (!reason.trim()) return res.status(400).json({ error: 'سبب الإلغاء مطلوب.' });
      const refund_amount = financeMoney(req.body.refund_amount, 'مبلغ الاسترداد');
      const is_admin = req.user && req.user.role === 'admin';

      await db.withTransaction(async (tx) => {
        const existing = await tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
        if (!existing) { const e = new Error('الفحص غير موجود.'); e.status = 404; throw e; }
        const denied = checkStudyTransition(existing, req.user, 'cancel', 'cancelled');
        if (denied) throw denied;
        if (existing.status === 'cancelled' || refund_amount > existing.paid_amount) throw financeError(400, 'الفحص ملغى أو مبلغ الاسترداد يتجاوز المدفوع.');
        const old_values = { status: existing.status, refund_amount: existing.refund_amount };

        await tx.run(
          `UPDATE studies SET status = 'cancelled', cancel_reason = ?, cancelled_at = CURRENT_TIMESTAMP, refund_amount = ? WHERE id = ?`,
          [reason, refund_amount, id]
        );
        const refundMethod = req.body.refund_payment_method === undefined ? existing.payment_method : req.body.refund_payment_method;
        await recordCancellationRefund(tx, existing, refund_amount, req.user.id, refundMethod);
        if (existing.status !== 'cancelled') await logStudyTransition(tx, existing, req.user, 'cancelled', 'cancel');
        await db.createAuditLog({
          study_id: id, action_type: 'cancel', old_values: JSON.stringify(old_values),
          new_values: JSON.stringify({ status: 'cancelled', cancel_reason: reason, cancelled_at: new Date().toISOString(), refund_amount, refund_payment_method: refundMethod }),
          reason, changed_by: req.user.id, approved_by: is_admin ? null : req.user.id
        }, tx);
        return tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
      });

      const full = await db.get(
        `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
         FROM studies s INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = s.assigned_doctor_id WHERE s.id = ?`, [id]);
      const enriched = attachStudyFolderMeta(full);
      if (pacsService && typeof pacsService.removeModalityWorklistFile === 'function') {
        void pacsService.removeModalityWorklistFile(enriched).catch(() => {});
      }
      broadcastEvent('study:updated', { study_id: enriched.id, status: enriched.status, accession_number: enriched.accession_number, full_name: enriched.full_name, modality: enriched.modality, study_name: enriched.study_name });
      if (refund_amount > 0) broadcastEvent('finance:updated', { kind: 'refund', study_id: id });
      res.json({ message: 'تم إلغاء الفحص بنجاح.', study: enriched });
    } catch (err) {
      await logRejectedTransition(req.user, err);
      console.error('POST /api/studies/:id/cancel error:', err);
      financeFail(res, err, 'تعذر إلغاء الفحص.');
    }
  });

  // Reschedule a study to another day. Payments remain unchanged.
  app.post('/api/studies/:id/reschedule', requireAuth, requireStudyWorkflowRole('reschedule', 'rescheduled', 'reception', 'admin'), requireManagerPin, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفحص غير صالح.' });
      const scheduled_date = cleanText(req.body.scheduled_date, 30);
      if (!isValidDateString(scheduled_date)) return res.status(400).json({ error: 'تاريخ التأجيل غير صالح.' });
      const reason = cleanText(req.body.reason, 500) || 'تأجيل إلى يوم آخر';
      const is_admin = req.user && req.user.role === 'admin';

      await db.withTransaction(async (tx) => {
        const existing = await tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
        if (!existing) { const e = new Error('الفحص غير موجود.'); e.status = 404; throw e; }
        const denied = checkStudyTransition(existing, req.user, 'reschedule', 'rescheduled');
        if (denied) throw denied;
        if (existing.status === 'cancelled') throw financeError(400, 'لا يمكن تأجيل فحص ملغى.');
        const old_values = { status: existing.status, scheduled_date: existing.scheduled_date };

        await tx.run(`UPDATE studies SET status = 'rescheduled', scheduled_date = ? WHERE id = ?`, [scheduled_date, id]);
        if (existing.status !== 'rescheduled') await logStudyTransition(tx, existing, req.user, 'rescheduled', 'reschedule');
        await db.createAuditLog({
          study_id: id, action_type: 'reschedule', old_values: JSON.stringify(old_values),
          new_values: JSON.stringify({ status: 'rescheduled', scheduled_date }),
          reason, changed_by: req.user.id, approved_by: is_admin ? null : req.user.id
        }, tx);
        return tx.get(`SELECT * FROM studies WHERE id = ?`, [id]);
      });

      const full = await db.get(
        `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
         FROM studies s INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = s.assigned_doctor_id WHERE s.id = ?`, [id]);
      const enriched = attachStudyFolderMeta(full);
      if (pacsService && typeof pacsService.removeModalityWorklistFile === 'function') {
        void pacsService.removeModalityWorklistFile(enriched).catch(() => {});
      }
      broadcastEvent('study:updated', { study_id: enriched.id, status: enriched.status, accession_number: enriched.accession_number, full_name: enriched.full_name, modality: enriched.modality, study_name: enriched.study_name });
      res.json({ message: 'تم تأجيل الفحص بنجاح.', study: enriched });
    } catch (err) {
      await logRejectedTransition(req.user, err);
      console.error('POST /api/studies/:id/reschedule error:', err);
      financeFail(res, err, 'تعذر تأجيل الفحص.');
    }
  });

  app.get('/api/studies/:id/images', requireAuth, resolveStudyMiddleware, (req, res) => {
    const images = listStudyImages(req.studyRecord);
    const documents = listStudyDocuments(req.studyRecord);
    const imagesPurged = Boolean(Number(req.studyRecord.images_purged));
    res.json({
      study_id: req.studyRecord.id,
      patient_id: req.studyRecord.patient_id,
      folder_path: req.studyDirInfo.relativePath,
      image_count: images.length,
      document_count: documents.length,
      images_purged: imagesPurged,
      images_purged_at: req.studyRecord.images_purged_at || null,
      images_purged_notice_ar: imagesPurged
        ? 'ملف المريض والتقرير الطبي مكتملان، وتمت أرشفة الصور الخام تلقائياً لتوفير المساحة'
        : null,
      images,
      documents
    });
  });

  app.post(
    '/api/studies/:id/images',
    requireAuth,
    studyMutationLock,
    resolveStudyMiddleware,
    requireEditableMedia,
    (req, res, next) => {
      uploadStudyImages.array('images', 30)(req, res, (err) => {
        if (err) {
          return res.status(400).json({ error: err.message || 'فشل رفع الصور. تأكد من الصيغة والحجم.' });
        }
        next();
      });
    },
    async (req, res) => {
      const incomingFiles = req.files || [];
      if (incomingFiles.length === 0) {
        return res.status(400).json({ error: 'لم يتم اختيار أي صور أو ملفات PDF للرفع.' });
      }

      const savedResults = [];
      let totalOriginalBytes = 0;
      let totalCompressedBytes = 0;
      let savedImageCount = 0;
      let savedPdfCount = 0;
      let totalStoredBytes = 0;

      try {
        for (const file of incomingFiles) {
          if (isPdfUpload(file)) {
            const result = savePdfDocument(file, req.studyDirInfo.fullPath);
            savedResults.push(result);
            savedPdfCount += 1;
            totalOriginalBytes += result.original_bytes;
            totalCompressedBytes += result.compressed_bytes;
            totalStoredBytes += result.stored_bytes;
            continue;
          }
          const result = await saveStudyImage(file, req.studyDirInfo.fullPath);
          savedResults.push(result);
          savedImageCount += 1;
          totalStoredBytes += result.stored_bytes;
          totalOriginalBytes += result.original_bytes;
          totalCompressedBytes += result.compressed_bytes;
        }
      } catch (err) {
        console.error('Attachment processing error:', err);
        // Clean up any files written before failure
        for (const item of savedResults) {
          const cleanupPath = item.image_directory || path.resolve(req.studyDirInfo.fullPath, item.filename);
          if (cleanupPath.startsWith(req.studyDirInfo.fullPath + path.sep)) {
            try { fs.rmSync(cleanupPath, { recursive: true, force: true }); } catch (cleanupError) {
              console.warn('Attachment rollback cleanup failed:', cleanupError.message);
            }
          }
        }
        const pdfError = err && typeof err.message === 'string' && err.message.includes('PDF');
        return res.status(400).json({
          error: pdfError ? err.message : 'تعذر معالجة أحد الملفات المرفوعة. تأكد أن الصور أو ملفات PDF صالحة وغير تالفة.'
        });
      }

      const images = listStudyImages(req.studyRecord);
      const documents = listStudyDocuments(req.studyRecord);
      broadcastEvent('study:images_updated', {
        study_id: req.studyRecord.id,
        accession_number: req.studyRecord.accession_number,
        full_name: req.studyRecord.full_name,
        image_count: images.length,
        document_count: documents.length,
        added_count: savedResults.length,
        format: 'webp',
        action: 'upload'
      });

      const messageParts = [];
      if (savedImageCount) {
        messageParts.push(`${savedImageCount} صورة أصلية مع نسخة معاينة WebP`);
      }
      if (savedPdfCount) {
        messageParts.push(`${savedPdfCount} ملف PDF`);
      }

      res.status(201).json({
        message: `تم رفع ${messageParts.join(' و ')} بنجاح.`,
        folder_path: req.studyDirInfo.relativePath,
        added_count: savedResults.length,
        added_image_count: savedImageCount,
        added_document_count: savedPdfCount,
        format: 'webp',
        original_bytes: totalOriginalBytes,
        compressed_bytes: totalCompressedBytes,
        saved_percent: null,
        stored_bytes: totalStoredBytes,
        uploaded: savedResults.map((r) => r.filename),
        image_count: images.length,
        document_count: documents.length,
        images,
        documents
      });
    }
  );

  app.get(['/api/studies/:id/images/:filename', '/api/studies/:id/document-content'], requireAuth, resolveStudyMiddleware, (req, res) => {
    const raw = req.params.filename === undefined;
    const rawName = raw ? req.query.file : req.params.filename;
    if (typeof rawName !== 'string' || !rawName || path.basename(rawName) !== rawName) {
      return res.status(400).json({ error: 'اسم الملف غير صالح.' });
    }
    const ext = path.extname(rawName).toLowerCase();
    const isDocument = ALLOWED_DOCUMENT_EXTS.has(ext);
    if (!ALLOWED_IMAGE_EXTS.has(ext) && !isDocument) {
      return res.status(400).json({ error: 'نوع الملف غير مسموح به.' });
    }
    const quality = req.query.quality;
    if (quality !== undefined && quality !== 'original' && quality !== 'display') {
      return res.status(400).json({ error: 'جودة الصورة غير صالحة.' });
    }
    if (isDocument && quality !== undefined) return res.status(400).json({ error: 'خيار الجودة متاح للصور فقط.' });
    const files = !isDocument ? getStudyImageFiles(req.studyDirInfo.fullPath, rawName) : null;
    let targetPath = files ? (quality === 'original' ? files.originalPath : files.displayPath)
      : path.resolve(req.studyDirInfo.fullPath, rawName);
    // Never present a legacy compressed image as a recoverable original.
    if (!isDocument && quality === 'original' && !files) {
      return res.status(404).json({ error: 'الصورة الأصلية غير متوفرة لهذه الصورة القديمة.', code: 'ORIGINAL_UNAVAILABLE' });
    }
    if (!targetPath || !targetPath.startsWith(req.studyDirInfo.fullPath + path.sep) || !fs.existsSync(targetPath)) {
      return res.status(404).json({ error: quality === 'original' ? 'الصورة الأصلية غير متوفرة.' : (isDocument ? 'الملف غير موجود.' : 'الصورة غير موجودة.') });
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (!isDocument && quality === 'original') {
      res.attachment(files.originalName);
      res.type(path.extname(files.originalFile));
      return res.sendFile(targetPath);
    }
    if (raw && isDocument) {
      // Serve bytes for PDF.js without invoking the browser's inline PDF viewer.
      res.setHeader('Content-Type', 'application/octet-stream');
    } else if (isDocument) {
      // Open inline in the browser's built-in PDF viewer (new tab) instead of forcing a download.
      const asciiName = rawName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${asciiName}"`);
    }
    res.sendFile(targetPath);
  });

  app.delete('/api/studies/:id/images/:filename', requireAuth, requireManagerPin, studyMutationLock, resolveStudyMiddleware, requireEditableMedia, async (req, res) => {
    const rawName = req.params.filename || '';
    if (!rawName || path.basename(rawName) !== rawName) {
      return res.status(400).json({ error: 'اسم الملف غير صالح.' });
    }
    const deleteExt = path.extname(rawName).toLowerCase();
    if (!ALLOWED_IMAGE_EXTS.has(deleteExt) && !ALLOWED_DOCUMENT_EXTS.has(deleteExt)) {
      return res.status(400).json({ error: 'نوع الملف غير مسموح به.' });
    }
    const files = ALLOWED_IMAGE_EXTS.has(deleteExt) ? getStudyImageFiles(req.studyDirInfo.fullPath, rawName) : null;
    const targetPath = files ? files.directory : path.resolve(req.studyDirInfo.fullPath, rawName);
    if (!targetPath.startsWith(req.studyDirInfo.fullPath + path.sep)) {
      return res.status(403).json({ error: 'وصول غير مصرح به.' });
    }
    if (!fs.existsSync(targetPath)) {
      return res.status(404).json({ error: 'الصورة غير موجودة.' });
    }

    try {
      await deleteAuditedAttachment(req, targetPath, req.studyRecord.id, {
        attachment: rawName, type: ALLOWED_IMAGE_EXTS.has(deleteExt) ? 'image' : 'pdf'
      });
      const images = listStudyImages(req.studyRecord);
      const documents = listStudyDocuments(req.studyRecord);
      broadcastEvent('study:images_updated', {
        study_id: req.studyRecord.id,
        accession_number: req.studyRecord.accession_number,
        full_name: req.studyRecord.full_name,
        image_count: images.length,
        document_count: documents.length,
        action: 'delete'
      });
      res.json({
        message: ALLOWED_DOCUMENT_EXTS.has(deleteExt) ? 'تم حذف ملف PDF من مجلد المريض.' : 'تم حذف الصورة من مجلد المريض.',
        image_count: images.length,
        document_count: documents.length,
        images,
        documents
      });
    } catch (err) {
      console.error('DELETE image error:', err);
      res.status(500).json({ error: 'تعذر حذف المرفق أو تسجيله.' });
    }
  });

  app.get('/api/studies/:id/download-zip', requireAuth, resolveStudyMiddleware, async (req, res) => {
    try {
      const study = req.studyRecord;
      const centerSettings = await db.getCenterSettings();
      const images = listStudyImages(study);
      const safeAcc = (study.accession_number || `study_${study.id}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      const safePatCode = (study.patient_code || `patient_${study.patient_id}`).replace(/[^a-zA-Z0-9_-]/g, '_');
      const zipFilename = `${safePatCode}_${safeAcc}.zip`;

      const archive = typeof archiver === 'function'
        ? archiver('zip', { zlib: { level: 6 } })
        : new archiver.ZipArchive({ zlib: { level: 6 } });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);

      archive.on('error', (err) => {
        console.error('ZIP archive error:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'حدث خطأ أثناء ضغط ملفات المريض.' });
        } else {
          res.end();
        }
      });

      archive.pipe(res);

      // 1. Add all patient study images inside images/
      const imageFilenames = [];
      for (const img of images) {
        const files = getStudyImageFiles(req.studyDirInfo.fullPath, img.filename);
        const absPath = files ? files.displayPath : path.resolve(req.studyDirInfo.fullPath, img.filename);
        if (absPath && absPath.startsWith(req.studyDirInfo.fullPath + path.sep) && fs.existsSync(absPath)) {
          archive.file(absPath, { name: `images/${img.filename}` });
          imageFilenames.push(img.filename);
        }
        if (files?.originalPath && fs.existsSync(files.originalPath)) {
          archive.file(files.originalPath, { name: `originals/${files.id}-${files.originalFile}` });
        }
      }

      // 1b. Add PDF attachments inside attachments/
      for (const doc of listStudyDocuments(study)) {
        const absPath = path.resolve(req.studyDirInfo.fullPath, doc.filename);
        if (absPath.startsWith(req.studyDirInfo.fullPath + path.sep) && fs.existsSync(absPath)) {
          archive.file(absPath, { name: `attachments/${doc.filename}` });
        }
      }

      // 1c. Add the server-generated Final PDF (Single Source of Truth) when approved
      const finalPdfPath = getComprehensivePdfPath(study);
      if (finalPdfPath && fs.existsSync(finalPdfPath)) {
        archive.file(finalPdfPath, { name: `Final_Report_${safeAcc}.pdf` });
      }

      // 2. Add standalone print-ready HTML medical report (with image gallery links)
      const reportHtml = buildStandaloneReportHtml(study, imageFilenames, centerSettings);
      archive.append(reportHtml, { name: `Medical_Report_${safeAcc}.html` });

      // 3. Add plain-text medical report summary
      const plainReport = [
        `${centerSettings.center_name_en || 'RADIOLOGY CENTER'} — MEDICAL REPORT`,
        '============================================================',
        `Patient Name     : ${study.full_name}`,
        `Patient ID       : ${study.patient_code}`,
        `Age / Gender     : ${study.age ?? '-'} / ${study.gender || '-'}`,
        `Phone            : ${study.phone || '-'}`,
        `Referring Doctor : ${study.referring_doctor || '-'}`,
        `Accession No.    : ${study.accession_number}`,
        `Modality         : ${study.modality}`,
        `Examination      : ${study.study_name}`,
        `Status           : ${study.status}`,
        `Date             : ${study.created_at}`,
        `Attached Images  : ${imageFilenames.length}`,
        '============================================================',
        '',
        stripHtmlToPlainText(study.report_text)
      ].join('\r\n');
      archive.append(plainReport, { name: `Medical_Report_${safeAcc}.txt` });

      // 4. Add structured study metadata JSON
      archive.append(
        JSON.stringify(
          {
            patient_code: study.patient_code,
            full_name: study.full_name,
            age: study.age,
            gender: study.gender,
            phone: study.phone,
            referring_doctor: study.referring_doctor,
            accession_number: study.accession_number,
            modality: study.modality,
            study_name: study.study_name,
            status: study.status,
            created_at: study.created_at,
            images: imageFilenames,
            image_attachments: images.map(img => ({ filename: img.filename, legacy: img.legacy,
              display: img.display_available === false ? null : `images/${img.filename}`,
              original: img.original_available ? `originals/${STUDY_IMAGE_NAME_RE.exec(img.filename)[1]}-original${path.extname(img.original_path)}` : null,
              original_name: img.original_name || null }))
          },
          null,
          2
        ),
        { name: 'Study_Info.json' }
      );

      archive.finalize();
    } catch (err) {
      console.error('GET /api/studies/:id/download-zip error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'تعذر إنشاء الملف المضغوط للمريض.' });
      }
    }
  });

  app.get('/api/studies/:id/deliveries', requireRoles('reception', 'admin', 'doctor'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) throw financeError(400, 'معرّف الفحص غير صالح.');
      const study = await db.get('SELECT id FROM studies WHERE id=?', [id]);
      if (!study) throw financeError(404, 'الفحص غير موجود.');
      const rows = await db.all(`SELECT d.id,d.sent_to,d.phone,d.revision,d.created_at,u.full_name AS user_name
        FROM report_deliveries d JOIN users u ON u.id=d.user_id WHERE d.study_id=? ORDER BY d.id DESC LIMIT 200`, [id]);
      res.json(rows);
    } catch (error) { financeFail(res, error, 'تعذر تحميل سجل الإرسال.'); }
  });
  app.post('/api/studies/:id/deliveries', requireRoles('reception', 'admin'), studyMutationLock, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id), recipient = req.body?.sent_to;
      const phone = String(req.body?.phone || '');
      if (!id || !['patient', 'doctor', 'custom'].includes(recipient) || !/^[1-9]\d{7,14}$/.test(phone)) throw financeError(400, 'نوع المستلم أو رقم الهاتف غير صالح.');
      const toggles = await getEffectiveFeatureToggles();
      const result = await db.withTransaction(async tx => {
        const study = await reportStudy(tx, id);
        if (!study) throw financeError(404, 'الفحص غير موجود.');
        await assertUnpaidDeliveryAllowed(study, req.user, toggles);
        const file = getComprehensivePdfPath(study);
        if (!file || !fs.existsSync(file) || req.body.revision !== study.approved_pdf_revision) throw financeError(409, 'الملف المعتمد غير متاح أو تغير؛ أعد تحميل الحالة.');
        const saved = await tx.run('INSERT INTO report_deliveries(study_id,sent_to,phone,revision,user_id) VALUES(?,?,?,?,?)', [id,recipient,phone,study.approved_pdf_revision,req.user.id]);
        await tx.run('UPDATE studies SET whatsapp_sent_at=CURRENT_TIMESTAMP WHERE id=?', [id]);
        await db.createAuditLog({study_id:id, action_type:'edit', old_values:'{}',
          new_values:JSON.stringify({delivery_initiated:true,sent_to:recipient,phone,revision:study.approved_pdf_revision}),
          reason:'whatsapp_delivery_initiated', changed_by:req.user.id}, tx);
        return tx.get('SELECT id,sent_to,phone,revision,created_at FROM report_deliveries WHERE id=?', [saved.lastID]);
      });
      broadcastEvent('study:updated', {study_id:id, status:'completed'});
      res.status(201).json({...result, message:'تم تسجيل فتح المحادثة؛ تأكد من إرفاق الملف وإرساله يدوياً.'});
    } catch (error) { financeFail(res, error, 'تعذر تسجيل محاولة الإرسال.'); }
  });

  // ─── Mark a study as sent via WhatsApp (whatsapp_sent_at) ───────────────────
  app.post('/api/studies/:id/whatsapp-sent', requireAuth, resolveStudyMiddleware, async (req, res) => {
    try {
      // Sharing a report through the existing WhatsApp mechanism is the "share
      // via existing mechanisms" capability — enforced server-side.
      const perms = await requireRecordPermissionInline(req, res, 'share_documents');
      if (!perms) {
        await auditRecordAccess(req, req.studyRecord.patient_id, {
          studyId: req.studyRecord.id,
          action: 'document_share_denied',
          entityType: 'study',
          entityId: req.studyRecord.id,
          permission: 'share_documents'
        });
          // Respond only AFTER the refusal is recorded, so the audit
          // row exists by the time the caller sees the 403.
          return denyRecordPermissionInline(req, res, 'share_documents');
      }
      const study = req.studyRecord;
      const target = new Date().toISOString();
      await db.run(`UPDATE studies SET whatsapp_sent_at = ? WHERE id = ?`, [target, study.id]);
      const updated = await db.get(
        `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                doc.full_name AS assigned_doctor_name, doc.username AS assigned_doctor_username
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN users doc ON doc.id = s.assigned_doctor_id
         WHERE s.id = ?`,
        [study.id]
      );
      const enriched = attachStudyFolderMeta(updated);
      broadcastEvent('study:updated', {
        study_id: enriched.id,
        status: enriched.status,
        accession_number: enriched.accession_number,
        full_name: enriched.full_name,
        modality: enriched.modality,
        study_name: enriched.study_name
      });
      res.json({ ...enriched, message: 'تم تسجيل وقت إرسال واتساب الحالة.' });
    } catch (err) {
      console.error('POST /api/studies/:id/whatsapp-sent error:', err);
      res.status(500).json({ error: 'تعذر تسجيل وقت إرسال واتساب الحالة.' });
    }
  });
};
