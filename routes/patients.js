'use strict';

const { formatDisplayEnglishName, formatDicomPatientName } = require('../lib/worklist-format');

module.exports = function registerPatientRoutes(app, {
  db,
  requireAuth,
  requireRoles,
  enforcePatientProviderScope,
  studyProviderScope,
  providerScopeSql,
  patientHasProviderVisibleStudy,
  countPatientStudies,
  buildPatientCaseDossier,
  sanitizeStudyReport,
  removeStudyUploadDir,
  cleanText,
  parsePositiveId,
  financeFail,
  broadcastEvent
}) {
  // Static & list routes MUST precede dynamic /:id routes.
  app.get('/api/patients', requireAuth, async (req, res) => {
    try {
      const q = cleanText(req.query.q, 100);
      const scope = await studyProviderScope(req.user);
      const countScope = providerScopeSql(scope, 'cs');
      const dateScope = providerScopeSql(scope, 'ds');
      const existsScope = providerScopeSql(scope, 'es');
      const countFilter = countScope.sql ? ` AND ${countScope.sql}` : '';
      const dateFilter = dateScope.sql ? ` AND ${dateScope.sql}` : '';
      const patientFilter = existsScope.sql
        ? `WHERE EXISTS (SELECT 1 FROM studies es WHERE es.patient_id = p.id AND ${existsScope.sql})`
        : '';
      let rows;
      if (q) {
        const like = `%${q}%`;
        const where = existsScope.sql
          ? `WHERE (p.full_name LIKE ? OR p.phone LIKE ? OR p.patient_code LIKE ?)
             AND EXISTS (SELECT 1 FROM studies es WHERE es.patient_id = p.id AND ${existsScope.sql})`
          : `WHERE p.full_name LIKE ? OR p.phone LIKE ? OR p.patient_code LIKE ?`;
        rows = await db.all(
          `SELECT p.*,
                  (SELECT COUNT(*) FROM studies cs WHERE cs.patient_id = p.id${countFilter}) AS studies_count,
                  (SELECT MAX(ds.created_at) FROM studies ds WHERE ds.patient_id = p.id${dateFilter}) AS last_visit
           FROM patients p
           ${where}
           ORDER BY p.id DESC
           LIMIT 50`,
          [...countScope.params, ...dateScope.params, like, like, like, ...existsScope.params]
        );
      } else {
        rows = await db.all(
          `SELECT p.*,
                  (SELECT COUNT(*) FROM studies cs WHERE cs.patient_id = p.id${countFilter}) AS studies_count,
                  (SELECT MAX(ds.created_at) FROM studies ds WHERE ds.patient_id = p.id${dateFilter}) AS last_visit
           FROM patients p
           ${patientFilter}
           ORDER BY p.id DESC
           LIMIT 200`,
          [...countScope.params, ...dateScope.params, ...existsScope.params]
        );
      }
      res.json(rows);
    } catch (err) {
      console.error('GET /api/patients error:', err);
      res.status(500).json({ error: 'حدث خطأ أثناء جلب بيانات المرضى.' });
    }
  });

  app.get('/api/patients/check-duplicate', requireAuth, async (req, res) => {
    try {
      const rawPhone = cleanText(req.query.phone, 40);
      const rawName = cleanText(req.query.name, 150);
      const phoneDigits = rawPhone.replace(/\D+/g, '');
      const normalizedName = rawName.replace(/\s+/g, ' ').trim();

      if (phoneDigits.length < 6 && normalizedName.length < 3) {
        return res.json({ matches: [] });
      }

      const scope = await studyProviderScope(req.user);
      const countScope = providerScopeSql(scope, 'cs');
      const dateScope = providerScopeSql(scope, 'ds');
      const lastStudyScope = providerScopeSql(scope, 'ls');
      const debtScope = providerScopeSql(scope, 'rs');
      const existsScope = providerScopeSql(scope, 'es');
      const countFilter = countScope.sql ? ` AND ${countScope.sql}` : '';
      const dateFilter = dateScope.sql ? ` AND ${dateScope.sql}` : '';
      const lastStudyFilter = lastStudyScope.sql ? ` AND ${lastStudyScope.sql}` : '';
      const debtFilter = debtScope.sql ? ` AND ${debtScope.sql}` : '';
      const visiblePatientFilter = existsScope.sql
        ? ` AND EXISTS (SELECT 1 FROM studies es WHERE es.patient_id = p.id AND ${existsScope.sql})`
        : '';
      const conditions = [];
      const params = [];

      if (phoneDigits.length >= 6) {
        conditions.push(`REPLACE(REPLACE(REPLACE(COALESCE(p.phone, ''), ' ', ''), '-', ''), '+', '') LIKE ?`);
        params.push(`%${phoneDigits}%`);
      }
      if (normalizedName.length >= 3) {
        conditions.push(`LOWER(TRIM(p.full_name)) = LOWER(?) OR LOWER(p.full_name) LIKE LOWER(?)`);
        params.push(normalizedName, `%${normalizedName}%`);
      }

      const rows = await db.all(
        `SELECT p.*,
                (SELECT COUNT(*) FROM studies cs WHERE cs.patient_id = p.id${countFilter}) AS studies_count,
                (SELECT MAX(ds.created_at) FROM studies ds WHERE ds.patient_id = p.id${dateFilter}) AS last_visit,
                (SELECT ls.study_name FROM studies ls WHERE ls.patient_id = p.id${lastStudyFilter} ORDER BY ls.id DESC LIMIT 1) AS last_study_name,
                (SELECT ls.modality FROM studies ls WHERE ls.patient_id = p.id${lastStudyFilter} ORDER BY ls.id DESC LIMIT 1) AS last_study_modality,
                (
                  COALESCE((SELECT ROUND(SUM(rs.remaining_amount), 2) FROM studies rs WHERE rs.patient_id = p.id AND rs.status NOT IN ('cancelled', 'rescheduled')${debtFilter}), 0) +
                  COALESCE((SELECT ROUND(SUM(pp.remaining_amount), 2) FROM physio_packages pp WHERE pp.patient_id = p.id AND pp.status != 'cancelled'), 0)
                ) AS outstanding_debt,
                (SELECT COUNT(*) FROM physio_packages pp WHERE pp.patient_id = p.id AND pp.status = 'active' AND pp.remaining_sessions > 0) AS active_physio_packages,
                COALESCE((SELECT SUM(pp.remaining_sessions) FROM physio_packages pp WHERE pp.patient_id = p.id AND pp.status = 'active' AND pp.remaining_sessions > 0), 0) AS active_physio_remaining_sessions
         FROM patients p
         WHERE (${conditions.join(' OR ')})${visiblePatientFilter}
         ORDER BY
           CASE
             WHEN ? != '' AND REPLACE(REPLACE(REPLACE(COALESCE(p.phone, ''), ' ', ''), '-', ''), '+', '') = ? THEN 0
             WHEN ? != '' AND LOWER(TRIM(p.full_name)) = LOWER(?) THEN 1
             ELSE 2
           END,
           p.id DESC
         LIMIT 5`,
        [
          ...countScope.params,
          ...dateScope.params,
          ...lastStudyScope.params,
          ...lastStudyScope.params,
          ...debtScope.params,
          ...params,
          ...existsScope.params,
          phoneDigits,
          phoneDigits,
          normalizedName,
          normalizedName
        ]
      );

      const matches = rows.map((p) => {
        const pDigits = String(p.phone || '').replace(/\D+/g, '');
        const matchedByPhone = phoneDigits.length >= 6 && pDigits.includes(phoneDigits);
        const matchedByName = normalizedName.length >= 3 && String(p.full_name || '').toLowerCase().includes(normalizedName.toLowerCase());
        return {
          ...p,
          outstanding_debt: Math.round((Number(p.outstanding_debt) || 0) * 100) / 100,
          active_physio_packages: Number(p.active_physio_packages) || 0,
          active_physio_remaining_sessions: Number(p.active_physio_remaining_sessions) || 0,
          case_id: p.patient_code,
          match_reason: matchedByPhone && matchedByName ? 'both' : matchedByPhone ? 'phone' : 'name'
        };
      });

      res.json({ matches });
    } catch (err) {
      console.error('GET /api/patients/check-duplicate error:', err);
      res.status(500).json({ error: 'تعذر التحقق من تكرار بيانات المريض.' });
    }
  });

  app.get('/api/cases/lookup', requireAuth, async (req, res) => {
    try {
      const rawQuery = cleanText(req.query.q, 120);
      if (!rawQuery) {
        return res.status(400).json({ error: 'أدخل رقم الحالة (ID) أو كود المريض أو رقم الفحص للبحث.' });
      }

      const readScope = await studyProviderScope(req.user);
      const normalized = rawQuery.replace(/^#/, '').trim();
      let matchedPatient = null;
      let matchedStudyId = null;

      matchedPatient = await db.get(
        `SELECT * FROM patients WHERE UPPER(patient_code) = UPPER(?) LIMIT 1`,
        [normalized]
      );

      if (!matchedPatient && /^\d+$/.test(normalized)) {
        const numericId = parsePositiveId(normalized);
        if (numericId) {
          matchedPatient = await db.get(`SELECT * FROM patients WHERE id = ?`, [numericId]);
          if (!matchedPatient) {
            const studyMatch = await db.get(`SELECT id, patient_id FROM studies WHERE id = ?`, [numericId]);
            if (studyMatch) {
              matchedStudyId = studyMatch.id;
              matchedPatient = await db.get(`SELECT * FROM patients WHERE id = ?`, [studyMatch.patient_id]);
            }
          }
        }
      }

      if (!matchedPatient) {
        const studyByAcc = await db.get(
          `SELECT id, patient_id FROM studies WHERE UPPER(accession_number) = UPPER(?) LIMIT 1`,
          [normalized]
        );
        if (studyByAcc) {
          matchedStudyId = studyByAcc.id;
          matchedPatient = await db.get(`SELECT * FROM patients WHERE id = ?`, [studyByAcc.patient_id]);
        }
      }

      if (!matchedPatient) {
        const like = `%${normalized}%`;
        const candidates = await db.all(
          `SELECT DISTINCT p.*
           FROM patients p
           LEFT JOIN studies s ON s.patient_id = p.id
           WHERE UPPER(p.patient_code) LIKE UPPER(?)
              OR UPPER(COALESCE(s.accession_number, '')) LIKE UPPER(?)
              OR p.phone LIKE ?
              OR p.full_name LIKE ?
           ORDER BY p.id DESC
           LIMIT 10`,
          [like, like, like, like]
        );

        const visibleCandidates = [];
        for (const candidate of candidates) {
          if (await patientHasProviderVisibleStudy(candidate.id, readScope)) visibleCandidates.push(candidate);
        }
        if (visibleCandidates.length === 1) {
          matchedPatient = visibleCandidates[0];
          const matchingStudy = await db.get(
            `SELECT id FROM studies WHERE patient_id = ? AND UPPER(accession_number) LIKE UPPER(?) ORDER BY id DESC LIMIT 1`,
            [matchedPatient.id, like]
          );
          if (matchingStudy) matchedStudyId = matchingStudy.id;
        } else if (visibleCandidates.length > 1) {
          const listWithCounts = await Promise.all(
            visibleCandidates.map(async (p) => ({
              ...p,
              case_id: p.patient_code,
              short_case_id: `#${p.id}`,
              study_count: await countPatientStudies(p.id, readScope)
            }))
          );
          return res.json({ multiple: true, matches: listWithCounts });
        }
      }

      if (!matchedPatient) {
        return res.status(404).json({ error: `لم يتم العثور على ملف حالة مطابق لـ "${rawQuery}".` });
      }

      const dossier = await buildPatientCaseDossier(matchedPatient, matchedStudyId, readScope);
      if (!dossier) return res.status(404).json({ error: `لم يتم العثور على ملف حالة مطابق لـ "${rawQuery}".` });
      res.json({ multiple: false, ...dossier });
    } catch (err) {
      console.error('GET /api/cases/lookup error:', err);
      res.status(500).json({ error: 'حدث خطأ أثناء البحث عن ملف الحالة.' });
    }
  });

  // Instant Arabic-to-English patient name preview (checks learned overrides first)
  app.get('/api/patients/transliterate', requireAuth, async (req, res) => {
    try {
      const rawName = cleanText(req.query.name || '', 150);
      if (!rawName) {
        return res.json({ english_name: '', dicom_name: '' });
      }
      const overridesMap = await db.getTransliterationOverridesMap();
      const english_name = formatDisplayEnglishName(rawName, overridesMap);
      const dicom_name = formatDicomPatientName(english_name || rawName, overridesMap);
      res.json({ english_name, dicom_name });
    } catch (err) {
      console.error('GET /api/patients/transliterate error:', err);
      res.status(500).json({ error: 'تعذر تحويل الاسم إلى الإنجليزية.' });
    }
  });

  // Every ID-based patient route shares the same provider visibility gate.
  app.use('/api/patients/:id', requireAuth, enforcePatientProviderScope);

  app.get('/api/patients/:id', requireAuth, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });

      const readScope = Object.hasOwn(req, 'patientProviderScope')
        ? req.patientProviderScope
        : await studyProviderScope(req.user);
      const patientScope = providerScopeSql(readScope, 'visible');
      const patient = await db.get(
        `SELECT p.* FROM patients p WHERE p.id = ?${patientScope.sql
          ? ` AND EXISTS (SELECT 1 FROM studies visible WHERE visible.patient_id = p.id AND ${patientScope.sql})`
          : ''}`,
        [id, ...patientScope.params]
      );
      if (!patient) return res.status(404).json({ error: 'المريض غير موجود.' });

      const studyScope = providerScopeSql(readScope, 's');
      const studies = await db.all(
        `SELECT s.* FROM studies s WHERE s.patient_id = ?${studyScope.sql ? ` AND ${studyScope.sql}` : ''} ORDER BY s.id DESC`,
        [id, ...studyScope.params]
      );
      res.json({ ...patient, studies: studies.map(sanitizeStudyReport) });
    } catch (err) {
      console.error('GET /api/patients/:id error:', err);
      res.status(500).json({ error: 'تعذر جلب ملف المريض.' });
    }
  });

  app.get('/api/patients/:id/history', requireAuth, async (req, res) => {
    try {
      const patientId = parsePositiveId(req.params.id);
      if (!patientId) return res.status(400).json({ error: 'معرّف الحالة غير صالح.' });

      const patient = await db.get(`SELECT * FROM patients WHERE id = ?`, [patientId]);
      if (!patient) return res.status(404).json({ error: 'ملف المريض غير موجود.' });

      const readScope = Object.hasOwn(req, 'patientProviderScope')
        ? req.patientProviderScope
        : await studyProviderScope(req.user);
      const dossier = await buildPatientCaseDossier(patient, null, readScope);
      if (!dossier) return res.status(404).json({ error: 'ملف المريض غير موجود.' });
      res.json(dossier);
    } catch (err) {
      console.error('GET /api/patients/:id/history error:', err);
      res.status(500).json({ error: 'تعذر تحميل سجل الفحوصات السابقة للمريض.' });
    }
  });

  app.post('/api/patients', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const full_name = cleanText(req.body.full_name, 150);
      if (!full_name) {
        return res.status(400).json({ error: 'اسم المريض مطلوب.' });
      }
      const ageRaw = req.body.age;
      let age = null;
      if (ageRaw !== undefined && ageRaw !== null && ageRaw !== '') {
        const parsedAge = parseInt(ageRaw, 10);
        if (Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 150) {
          return res.status(400).json({ error: 'السن يجب أن يكون رقماً بين 0 و 150.' });
        }
        age = parsedAge;
      }
      const gender = req.body.gender === 'أنثى' ? 'أنثى' : 'ذكر';
      const phone = cleanText(req.body.phone, 40);
      const referring_doctor = cleanText(req.body.referring_doctor, 120);
      const rawEnglishName = req.body.english_name !== undefined ? cleanText(req.body.english_name, 150) : '';
      const created = await db.withTransaction(async (tx) => {
        const overridesMap = await db.getTransliterationOverridesMap(tx);
        const english_name = rawEnglishName || formatDisplayEnglishName(full_name, overridesMap);
        const patient_code = await db.generatePatientCode(tx);
        const result = await tx.run(
          `INSERT INTO patients (patient_code, full_name, english_name, age, gender, phone, referring_doctor)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [patient_code, full_name, english_name, age, gender, phone, referring_doctor]
        );
        if (rawEnglishName) {
          await db.learnTransliterationOverrides(full_name, rawEnglishName, tx);
        }
        return tx.get(`SELECT * FROM patients WHERE id = ?`, [result.lastID]);
      });
      res.status(201).json(created);
    } catch (err) {
      console.error('POST /api/patients error:', err);
      financeFail(res, err, 'تعذر إضافة بيانات المريض.');
    }
  });

  app.put('/api/patients/:id', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });

      const existing = await db.get(`SELECT * FROM patients WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'المريض غير موجود.' });

      const full_name = cleanText(req.body.full_name ?? existing.full_name, 150);
      if (!full_name) return res.status(400).json({ error: 'اسم المريض مطلوب.' });

      let age = existing.age;
      if (req.body.age !== undefined) {
        if (req.body.age === '' || req.body.age === null) {
          age = null;
        } else {
          const parsedAge = parseInt(req.body.age, 10);
          if (Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 150) {
            return res.status(400).json({ error: 'السن غير صالح.' });
          }
          age = parsedAge;
        }
      }
      const gender = req.body.gender ? (req.body.gender === 'أنثى' ? 'أنثى' : 'ذكر') : existing.gender;
      const phone = req.body.phone !== undefined ? cleanText(req.body.phone, 40) : existing.phone;
      const referring_doctor = req.body.referring_doctor !== undefined
        ? cleanText(req.body.referring_doctor, 120)
        : existing.referring_doctor;
      const english_name = req.body.english_name !== undefined
        ? cleanText(req.body.english_name, 150)
        : (existing.english_name || '');

      await db.run(
        `UPDATE patients SET full_name = ?, english_name = ?, age = ?, gender = ?, phone = ?, referring_doctor = ? WHERE id = ?`,
        [full_name, english_name, age, gender, phone, referring_doctor, id]
      );
      if (req.body.english_name !== undefined && english_name) {
        await db.learnTransliterationOverrides(full_name, english_name);
      }
      const updated = await db.get(`SELECT * FROM patients WHERE id = ?`, [id]);
      res.json(updated);
    } catch (err) {
      console.error('PUT /api/patients/:id error:', err);
      res.status(500).json({ error: 'تعذر تحديث بيانات المريض.' });
    }
  });

  app.delete('/api/patients/:id', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });

      const patientStudies = await db.all(`SELECT id, patient_id FROM studies WHERE patient_id = ?`, [id]);
      const result = await db.run(`DELETE FROM patients WHERE id = ?`, [id]);
      if (result.changes === 0) return res.status(404).json({ error: 'المريض غير موجود.' });

      for (const st of patientStudies) {
        removeStudyUploadDir(st.patient_id, st.id);
        broadcastEvent('study:deleted', { study_id: st.id });
      }
      res.json({ message: 'تم حذف ملف المريض وجميع فحوصاته ومجلداته بنجاح.' });
    } catch (err) {
      console.error('DELETE /api/patients/:id error:', err);
      financeFail(res, err, 'تعذر حذف المريض.');
    }
  });
};
