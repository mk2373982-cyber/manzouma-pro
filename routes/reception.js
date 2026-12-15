'use strict';

module.exports = function registerReceptionRoutes(app, {
  db,
  requireAuth,
  requireRoles,
  cleanText,
  parsePositiveId,
  parseNonNegativeNumber,
  financeMoney,
  financeFail,
  broadcastEvent,
  ALLOWED_MODALITIES,
  ALLOWED_ENTITY_TYPES
}) {
  function parseOptionalCommissionNum(val, maxVal) {
    if (val === undefined || val === null || val === '') return null;
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0 || num > maxVal) return NaN;
    return Math.round(num * 100) / 100;
  }

  // ─── Quick Registration Exam Presets ────────────────────────────────────────
  app.get('/api/presets', requireAuth, async (req, res) => {
    try {
      const modality = req.query.modality;
      let rows;
      if (modality && ALLOWED_MODALITIES.includes(modality)) {
        rows = await db.all(
          `SELECT ep.*, rt.title AS template_title
           FROM exam_presets ep
           LEFT JOIN report_templates rt ON rt.id = ep.default_template_id
           WHERE ep.modality = ?
           ORDER BY ep.sort_order ASC, ep.id ASC`,
          [modality]
        );
      } else {
        rows = await db.all(
          `SELECT ep.*, rt.title AS template_title
           FROM exam_presets ep
           LEFT JOIN report_templates rt ON rt.id = ep.default_template_id
           ORDER BY ep.sort_order ASC, ep.id ASC`
        );
      }
      res.json(rows);
    } catch (err) {
      console.error('GET /api/presets error:', err);
      res.status(500).json({ error: 'تعذر تحميل الفورمات الجاهزة.' });
    }
  });

  app.post('/api/presets', requireRoles('admin'), async (req, res) => {
    try {
      const preset_name = cleanText(req.body.preset_name, 140);
      const modality = req.body.modality;
      const study_name = cleanText(req.body.study_name, 200);
      const default_price = parseNonNegativeNumber(req.body.default_price, null);
      const default_notes = cleanText(req.body.default_notes, 400);
      const sort_order = Number.isFinite(Number(req.body.sort_order)) ? Math.max(0, Math.min(9999, parseInt(req.body.sort_order, 10))) : 0;
      const commission_percent = parseOptionalCommissionNum(req.body.commission_percent, 100);
      const commission_fixed = parseOptionalCommissionNum(req.body.commission_fixed, 1000000);
      const referring_commission_percent = parseOptionalCommissionNum(req.body.referring_commission_percent, 100);
      const referring_commission_fixed = parseOptionalCommissionNum(req.body.referring_commission_fixed, 1000000);
      if ([commission_percent, commission_fixed, referring_commission_percent, referring_commission_fixed].some(Number.isNaN)) {
        return res.status(400).json({ error: 'قيمة النسبة (0–100%) أو المبلغ الثابت للعمولة غير صالحة.' });
      }
      let default_template_id = null;

      if (req.body.default_template_id !== undefined && req.body.default_template_id !== null && req.body.default_template_id !== '') {
        const parsedTplId = parsePositiveId(req.body.default_template_id);
        if (!parsedTplId) return res.status(400).json({ error: 'معرّف قالب التقرير غير صالح.' });
        const tplExists = await db.get(`SELECT id FROM report_templates WHERE id = ?`, [parsedTplId]);
        if (!tplExists) return res.status(400).json({ error: 'قالب التقرير المرتبط غير موجود.' });
        default_template_id = parsedTplId;
      }

      if (!preset_name) return res.status(400).json({ error: 'اسم الفورمة السريعة مطلوب.' });
      if (!ALLOWED_MODALITIES.includes(modality)) return res.status(400).json({ error: 'نوع الجهاز غير صالح.' });
      if (!study_name) return res.status(400).json({ error: 'اسم الفحص الرسمي مطلوب.' });
      if (default_price === null) return res.status(400).json({ error: 'السعر الافتراضي غير صالح.' });

      const result = await db.run(
        `INSERT INTO exam_presets (preset_name, modality, study_name, default_price, default_notes, default_template_id, sort_order, commission_percent, commission_fixed, referring_commission_percent, referring_commission_fixed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [preset_name, modality, study_name, default_price, default_notes, default_template_id, sort_order, commission_percent, commission_fixed, referring_commission_percent, referring_commission_fixed]
      );
      const created = await db.get(
        `SELECT ep.*, rt.title AS template_title
         FROM exam_presets ep
         LEFT JOIN report_templates rt ON rt.id = ep.default_template_id
         WHERE ep.id = ?`,
        [result.lastID]
      );
      broadcastEvent('presets:updated', { action: 'create', preset_id: created.id });
      res.status(201).json(created);
    } catch (err) {
      console.error('POST /api/presets error:', err);
      res.status(500).json({ error: 'تعذر إضافة الفورمة الجاهزة.' });
    }
  });

  app.put('/api/presets/:id', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفورمة غير صالح.' });

      const existing = await db.get(`SELECT * FROM exam_presets WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'الفورمة غير موجودة.' });

      const preset_name = req.body.preset_name !== undefined ? cleanText(req.body.preset_name, 140) : existing.preset_name;
      const modality = req.body.modality !== undefined ? req.body.modality : existing.modality;
      const study_name = req.body.study_name !== undefined ? cleanText(req.body.study_name, 200) : existing.study_name;
      const default_price = req.body.default_price !== undefined ? parseNonNegativeNumber(req.body.default_price, null) : existing.default_price;
      const default_notes = req.body.default_notes !== undefined ? cleanText(req.body.default_notes, 400) : existing.default_notes;
      const sort_order = req.body.sort_order !== undefined && Number.isFinite(Number(req.body.sort_order))
        ? Math.max(0, Math.min(9999, parseInt(req.body.sort_order, 10)))
        : existing.sort_order;
      const commission_percent = req.body.commission_percent !== undefined
        ? parseOptionalCommissionNum(req.body.commission_percent, 100)
        : existing.commission_percent;
      const commission_fixed = req.body.commission_fixed !== undefined
        ? parseOptionalCommissionNum(req.body.commission_fixed, 1000000)
        : existing.commission_fixed;
      const referring_commission_percent = req.body.referring_commission_percent !== undefined
        ? parseOptionalCommissionNum(req.body.referring_commission_percent, 100)
        : existing.referring_commission_percent;
      const referring_commission_fixed = req.body.referring_commission_fixed !== undefined
        ? parseOptionalCommissionNum(req.body.referring_commission_fixed, 1000000)
        : existing.referring_commission_fixed;
      if ([commission_percent, commission_fixed, referring_commission_percent, referring_commission_fixed].some(Number.isNaN)) {
        return res.status(400).json({ error: 'قيمة النسبة (0–100%) أو المبلغ الثابت للعمولة غير صالحة.' });
      }

      let default_template_id = existing.default_template_id;
      if (req.body.default_template_id !== undefined) {
        if (req.body.default_template_id === null || req.body.default_template_id === '') {
          default_template_id = null;
        } else {
          const parsedTplId = parsePositiveId(req.body.default_template_id);
          if (!parsedTplId) return res.status(400).json({ error: 'معرّف قالب التقرير غير صالح.' });
          const tplExists = await db.get(`SELECT id FROM report_templates WHERE id = ?`, [parsedTplId]);
          if (!tplExists) return res.status(400).json({ error: 'قالب التقرير المرتبط غير موجود.' });
          default_template_id = parsedTplId;
        }
      }

      if (!preset_name) return res.status(400).json({ error: 'اسم الفورمة السريعة مطلوب.' });
      if (!ALLOWED_MODALITIES.includes(modality)) return res.status(400).json({ error: 'نوع الجهاز غير صالح.' });
      if (!study_name) return res.status(400).json({ error: 'اسم الفحص الرسمي مطلوب.' });
      if (default_price === null) return res.status(400).json({ error: 'السعر الافتراضي غير صالح.' });

      await db.run(
        `UPDATE exam_presets
         SET preset_name = ?, modality = ?, study_name = ?, default_price = ?, default_notes = ?, default_template_id = ?, sort_order = ?,
             commission_percent = ?, commission_fixed = ?, referring_commission_percent = ?, referring_commission_fixed = ?
         WHERE id = ?`,
        [preset_name, modality, study_name, default_price, default_notes, default_template_id, sort_order,
          commission_percent, commission_fixed, referring_commission_percent, referring_commission_fixed, id]
      );
      const updated = await db.get(
        `SELECT ep.*, rt.title AS template_title
         FROM exam_presets ep
         LEFT JOIN report_templates rt ON rt.id = ep.default_template_id
         WHERE ep.id = ?`,
        [id]
      );
      broadcastEvent('presets:updated', { action: 'update', preset_id: updated.id });
      res.json(updated);
    } catch (err) {
      console.error('PUT /api/presets/:id error:', err);
      res.status(500).json({ error: 'تعذر تحديث الفورمة الجاهزة.' });
    }
  });

  app.delete('/api/presets/:id', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الفورمة غير صالح.' });

      const result = await db.run(`DELETE FROM exam_presets WHERE id = ?`, [id]);
      if (result.changes === 0) return res.status(404).json({ error: 'الفورمة غير موجودة.' });
      broadcastEvent('presets:updated', { action: 'delete', preset_id: id });
      res.json({ message: 'تم حذف الفورمة الجاهزة بنجاح.' });
    } catch (err) {
      console.error('DELETE /api/presets/:id error:', err);
      res.status(500).json({ error: 'تعذر حذف الفورمة الجاهزة.' });
    }
  });

  // ─── Referring Doctors Directory ────────────────────────────────────────────
  app.get('/api/referring-doctors', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const name = cleanText(req.query.name, 160);
      if (name) {
        const row = await db.get(
          `SELECT doctor_name, whatsapp_phone, updated_at FROM referring_doctor_contacts WHERE doctor_name = ? COLLATE NOCASE`,
          [name]
        );
        return res.json(row || { doctor_name: name, whatsapp_phone: '' });
      }
      const rows = await db.all(
        `SELECT doctor_name, whatsapp_phone, updated_at FROM referring_doctor_contacts ORDER BY doctor_name COLLATE NOCASE ASC LIMIT 500`
      );
      res.json(rows);
    } catch (err) {
      console.error('GET /api/referring-doctors error:', err);
      res.status(500).json({ error: 'تعذر تحميل أرقام الأطباء المعالجين.' });
    }
  });

  // ─── Contracted Entities (Companies / Insurance / Discounts) ────────────────
  app.get('/api/contracted-entities', requireAuth, async (req, res) => {
    try {
      const activeOnly = req.query.active_only === '1';
      const rows = await db.all(
        `SELECT ce.*,
                COALESCE((SELECT ROUND(SUM(s.remaining_amount), 2) FROM studies s WHERE s.contracted_entity_id = ce.id AND s.status NOT IN ('cancelled', 'rescheduled')), 0) +
                COALESCE((SELECT ROUND(SUM(pp.remaining_amount), 2) FROM physio_packages pp WHERE pp.contracted_entity_id = ce.id AND pp.status != 'cancelled'), 0) AS open_balance
         FROM contracted_entities ce
         ${activeOnly ? 'WHERE ce.is_active = 1' : ''}
         ORDER BY ce.name ASC`
      );
      res.json({ entities: rows });
    } catch (err) {
      financeFail(res, err, 'تعذر جلب الجهات المتعاقدة.');
    }
  });

  app.post('/api/contracted-entities', requireRoles('admin', 'reception'), async (req, res) => {
    try {
      const name = cleanText(req.body.name, 160);
      if (!name) return res.status(400).json({ error: 'اسم الجهة المتعاقدة مطلوب.' });
      const entity_type = ALLOWED_ENTITY_TYPES.includes(req.body.entity_type) ? req.body.entity_type : 'company';
      const contact_person = cleanText(req.body.contact_person || '', 120);
      const phone = cleanText(req.body.phone || '', 40);
      const discount_percent = req.body.discount_percent !== undefined && req.body.discount_percent !== ''
        ? financeMoney(req.body.discount_percent, 'نسبة الخصم')
        : 0;
      if (discount_percent > 100) return res.status(400).json({ error: 'نسبة الخصم لا تزيد عن 100%.' });
      const notes = cleanText(req.body.notes || '', 400);

      const existing = await db.get(`SELECT id FROM contracted_entities WHERE name = ? COLLATE NOCASE`, [name]);
      if (existing) return res.status(409).json({ error: 'يوجد جهة متعاقدة مسجلة بنفس الاسم مسبقاً.' });

      const result = await db.run(
        `INSERT INTO contracted_entities (name, entity_type, contact_person, phone, discount_percent, notes)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [name, entity_type, contact_person, phone, discount_percent, notes]
      );
      const created = await db.get(`SELECT * FROM contracted_entities WHERE id = ?`, [result.lastID]);
      res.status(201).json({ entity: created, message: 'تم تسجيل الجهة المتعاقدة بنجاح.' });
    } catch (err) {
      financeFail(res, err, 'تعذر حفظ الجهة المتعاقدة.');
    }
  });

  app.put('/api/contracted-entities/:id', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الجهة غير صالح.' });
      const existing = await db.get(`SELECT * FROM contracted_entities WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'الجهة المتعاقدة غير موجودة.' });

      const name = req.body.name !== undefined ? cleanText(req.body.name, 160) : existing.name;
      if (!name) return res.status(400).json({ error: 'اسم الجهة مطلوب.' });
      const entity_type = req.body.entity_type !== undefined && ALLOWED_ENTITY_TYPES.includes(req.body.entity_type)
        ? req.body.entity_type
        : existing.entity_type;
      const contact_person = req.body.contact_person !== undefined ? cleanText(req.body.contact_person, 120) : existing.contact_person;
      const phone = req.body.phone !== undefined ? cleanText(req.body.phone, 40) : existing.phone;
      const discount_percent = req.body.discount_percent !== undefined
        ? financeMoney(req.body.discount_percent, 'نسبة الخصم')
        : existing.discount_percent;
      if (discount_percent > 100) return res.status(400).json({ error: 'نسبة الخصم لا تزيد عن 100%.' });
      const notes = req.body.notes !== undefined ? cleanText(req.body.notes, 400) : existing.notes;
      const is_active = req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

      await db.run(
        `UPDATE contracted_entities
         SET name = ?, entity_type = ?, contact_person = ?, phone = ?, discount_percent = ?, notes = ?, is_active = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [name, entity_type, contact_person, phone, discount_percent, notes, is_active, id]
      );
      res.json({ entity: await db.get(`SELECT * FROM contracted_entities WHERE id = ?`, [id]), message: 'تم تحديث بيانات الجهة المتعاقدة.' });
    } catch (err) {
      financeFail(res, err, 'تعذر تعديل الجهة المتعاقدة.');
    }
  });
};
