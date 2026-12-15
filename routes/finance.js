'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

module.exports = function registerFinanceRoutes(app, deps) {
  const {
    db,
    requireAuth,
    requireRoles,
    requireManagerPin,
    cleanText,
    parsePositiveId,
    parseNonNegativeNumber,
    isValidDateString,
    getTodayDateString,
    getMonthPrefixString,
    formatLocalYmd,
    financeError,
    financeMoney,
    financeFail,
    broadcastEvent,
    attachStudyFolderMeta,
    resolvePublicAssetFile,
    reportDocuments,
    sanitizeClinicalDataJson,
    studyInstanceUidFor,
    logStudyTransition,
    PUBLIC_DIR,
    ALLOWED_MODALITIES,
    ALLOWED_PAYMENT_METHODS,
    ALLOWED_EXPENSE_CATEGORIES
  } = deps;

  function financePeriod(input) {
    let from = input.from || null, to = input.to || null;
    if (!from && !to && input.period && input.period !== 'all' && input.period !== 'custom') {
      const now = new Date();
      const todayStr = formatLocalYmd(now);
      if (input.period === 'today') {
        from = todayStr;
        to = todayStr;
      } else if (input.period === 'week') {
        const weekAgo = new Date(now);
        weekAgo.setDate(now.getDate() - 6);
        from = formatLocalYmd(weekAgo);
        to = todayStr;
      } else if (input.period === 'month') {
        from = `${todayStr.slice(0, 8)}01`;
        to = todayStr;
      }
    }
    const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
    if ((from || to) && (!valid(from) || !valid(to) || from > to)) throw financeError(400, 'الفترة الزمنية غير صالحة؛ أرسل from وto بصيغة YYYY-MM-DD.');
    return { from, to };
  }
  function resolveEffectiveStudyPrice(row) {
    const direct = Number(row && row.price) || 0;
    if (direct > 0) return Math.round(direct * 100) / 100;
    const totalSessions = Number(row && row.pkg_total_sessions) || 0;
    const totalPkg = Number(row && row.pkg_total_amount) || 0;
    if (row && row.package_id && totalSessions > 0 && totalPkg > 0) {
      return Math.round((totalPkg / totalSessions) * 100) / 100;
    }
    return 0;
  }

  function computePerformingCaseCommission(doctor, row) {
    const effectivePrice = resolveEffectiveStudyPrice(row);
    const serviceFixed = Number(row && row.service_commission_fixed) || 0;
    const servicePercent = Number(row && row.service_commission_percent) || 0;
    if (serviceFixed > 0) {
      return {
        commission_type: 'fixed',
        commission_value: serviceFixed,
        effective_price: effectivePrice,
        cents: Math.round(serviceFixed * 100),
        rule_label: `${serviceFixed} ج.م (خدمة)`
      };
    }
    if (servicePercent > 0) {
      return {
        commission_type: 'percentage',
        commission_value: servicePercent,
        effective_price: effectivePrice,
        cents: Math.round(Math.round(effectivePrice * 100) * servicePercent / 100),
        rule_label: `${servicePercent}% (خدمة)`
      };
    }
    const type = doctor && doctor.commission_type === 'fixed' ? 'fixed' : 'percentage';
    const val = Number(doctor && doctor.commission_value) || 0;
    const cents = type === 'fixed'
      ? Math.round(val * 100)
      : Math.round(Math.round(effectivePrice * 100) * val / 100);
    return {
      commission_type: type,
      commission_value: val,
      effective_price: effectivePrice,
      cents,
      rule_label: type === 'fixed' ? `${val} ج.م` : `${val}%`
    };
  }

  function computeReferringCaseCommission(contact, row) {
    const effectivePrice = resolveEffectiveStudyPrice(row);
    const serviceFixed = Number(row && row.referring_service_fixed) || 0;
    const servicePercent = Number(row && row.referring_service_percent) || 0;
    if (serviceFixed > 0) {
      return {
        commission_type: 'fixed',
        commission_value: serviceFixed,
        effective_price: effectivePrice,
        cents: Math.round(serviceFixed * 100),
        rule_label: `${serviceFixed} ج.م (خدمة)`
      };
    }
    if (servicePercent > 0) {
      return {
        commission_type: 'percentage',
        commission_value: servicePercent,
        effective_price: effectivePrice,
        cents: Math.round(Math.round(effectivePrice * 100) * servicePercent / 100),
        rule_label: `${servicePercent}% (خدمة)`
      };
    }
    const type = contact && contact.commission_type === 'fixed' ? 'fixed' : 'percentage';
    const val = Number(contact && contact.commission_value) || 0;
    const cents = type === 'fixed'
      ? Math.round(val * 100)
      : Math.round(Math.round(effectivePrice * 100) * val / 100);
    return {
      commission_type: type,
      commission_value: val,
      effective_price: effectivePrice,
      cents,
      rule_label: type === 'fixed' ? `${val} ج.م` : `${val}%`
    };
  }

  async function unpaidDoctorCases(connection, doctorId, period) {
    return connection.all(`SELECT s.id, s.accession_number, s.modality, s.study_name, s.price, s.created_at,
        s.package_id, pp.total_amount AS pkg_total_amount, pp.total_sessions AS pkg_total_sessions,
        COALESCE(ep.commission_percent, ep2.commission_percent, 0) AS service_commission_percent,
        COALESCE(ep.commission_fixed, ep2.commission_fixed, 0) AS service_commission_fixed
      FROM studies s
      LEFT JOIN physio_packages pp ON pp.id = s.package_id
      LEFT JOIN exam_presets ep ON ep.id = s.preset_id
      LEFT JOIN exam_presets ep2 ON s.preset_id IS NULL AND ep2.id = (
        SELECT id FROM exam_presets WHERE modality = s.modality AND study_name = s.study_name ORDER BY id ASC LIMIT 1
      )
      WHERE COALESCE(s.performing_provider_id, s.assigned_doctor_id) = ?
        AND s.status = 'completed'
        AND NOT EXISTS(SELECT 1 FROM doctor_payout_cases pc WHERE pc.study_id = s.id)
        ${period.from ? "AND date(s.created_at,'localtime') BETWEEN ? AND ?" : ''}
      ORDER BY s.id`, period.from ? [doctorId, period.from, period.to] : [doctorId]);
  }
  function caseCommission(doctor, rowOrPrice) {
    if (rowOrPrice && typeof rowOrPrice === 'object') {
      return computePerformingCaseCommission(doctor, rowOrPrice).cents;
    }
    return doctor.commission_type === 'fixed' ? Math.round(doctor.commission_value * 100)
      : Math.round(Math.round(Number(rowOrPrice || 0) * 100) * doctor.commission_value / 100);
  }
  async function doctorFinanceSummary(connection, period) {
    const doctors = await connection.all("SELECT id,username,full_name,is_active,commission_type,commission_value FROM users WHERE role='doctor' ORDER BY id");
    for (const doctor of doctors) {
      const rows = await unpaidDoctorCases(connection, doctor.id, period);
      const approvedRows = await connection.all(
        `SELECT s.id, s.price, s.package_id, pp.total_amount AS pkg_total_amount, pp.total_sessions AS pkg_total_sessions
         FROM studies s
         LEFT JOIN physio_packages pp ON pp.id = s.package_id
         WHERE COALESCE(s.performing_provider_id, s.assigned_doctor_id) = ?
           AND s.status = 'completed'
           ${period.from ? "AND date(s.created_at,'localtime') BETWEEN ? AND ?" : ''}`,
        period.from ? [doctor.id, period.from, period.to] : [doctor.id]
      );
      const approvedRevenue = approvedRows.reduce((acc, r) => acc + resolveEffectiveStudyPrice(r), 0);
      const paid = await connection.get('SELECT COALESCE(SUM(amount),0) AS total FROM doctor_payouts WHERE doctor_id=?', [doctor.id]);
      Object.assign(doctor, {
        approved_cases: approvedRows.length,
        approved_revenue: Math.round(approvedRevenue * 100) / 100,
        unpaid_cases: rows.length,
        due_amount: rows.reduce((total, row) => total + caseCommission(doctor, row), 0) / 100,
        paid_total: paid.total
      });
    }
    return doctors;
  }
  app.put('/api/users/:id/commission', requireRoles('admin'), async (req,res) => {
    try {
      const id=parsePositiveId(req.params.id), type=req.body.commission_type;
      if (!id || !['percentage','fixed'].includes(type)) throw financeError(400,'نوع العمولة غير صالح (percentage أو fixed).');
      const value=financeMoney(req.body.commission_value,'قيمة العمولة');
      if ((type==='percentage' && value>100) || (type==='fixed' && value>1000000)) throw financeError(400,'النسبة بحد أقصى 100% والمبلغ الثابت بحد أقصى مليون.');
      const result=await db.run(`UPDATE users SET commission_type=?,commission_value=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND role='doctor'`,[type,value,id]);
      if (!result.changes) throw financeError(404,'حساب الطبيب/الأخصائي غير موجود.');
      const doctor=await db.get('SELECT id,full_name,commission_type,commission_value FROM users WHERE id=?',[id]);
      broadcastEvent('finance:updated',{kind:'commission',doctor_id:id});
      res.json({...doctor,message:'تم حفظ العمولة. التعديل يطبق على الحالات غير المسوّاة فقط.'});
    } catch(error) {financeFail(res,error,'تعذر حفظ عمولة الطبيب.');}
  });
  app.get('/api/finance/doctors', requireRoles('admin'), async (req,res) => {
    try {
      const period=financePeriod(req.query);
      const doctors=await db.withTransaction(tx=>doctorFinanceSummary(tx,period));
      res.json({doctors,...period,basis:'study_created_at',message:'النسبة الحالية للحالات المعتمدة غير المسوّاة. المدفوع السابق لا يعاد حسابه.'});
    } catch(error) {financeFail(res,error,'تعذر جلب مستحقات الأطباء.');}
  });
  app.get('/api/doctor-payouts', requireRoles('admin'), async (req,res) => {
    try {
      const period=financePeriod(req.query), params=[], conditions=[];
      if (req.query.doctor_id !== undefined) {
        const id=parsePositiveId(req.query.doctor_id);
        if (!id) throw financeError(400,'معرّف الطبيب غير صالح.');
        conditions.push('p.doctor_id=?');params.push(id);
      }
      if(period.from) {conditions.push("date(p.paid_at,'localtime') BETWEEN ? AND ?");params.push(period.from,period.to);}
      const rows=await db.all(`SELECT p.*,u.full_name AS doctor_name,actor.full_name AS paid_by_name
        FROM doctor_payouts p JOIN users u ON u.id=p.doctor_id JOIN users actor ON actor.id=p.paid_by
        ${conditions.length?'WHERE '+conditions.join(' AND '):''} ORDER BY p.id DESC LIMIT 200`,params);
      res.json({payouts:rows,limit:200});
    } catch(error) {financeFail(res,error,'تعذر جلب سجل الصرف.');}
  });
  // Body: {doctor_id, request_key, from?, to?, amount?, cases_count?, period_note?}.
  // from/to select study creation dates; amount/cases_count are optimistic guards.
  // The endpoint settles ALL eligible cases in that range, not arbitrary advances.
  app.post('/api/doctor-payouts', requireRoles('admin'), async (req,res) => {
    try {
      const doctorId=parsePositiveId(req.body.doctor_id), period=financePeriod(req.body);
      if(!doctorId) throw financeError(400,'معرّف الطبيب غير صالح.');
      const key=req.get('Idempotency-Key') || req.body.request_key;
      if(typeof key!=='string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw financeError(400,'أرسل request_key فريداً (16–100 حرف أو رقم) لمنع تكرار طلب الصرف.');
      const note=cleanText(req.body.period_note,300);
      const result=await db.withTransaction(async tx=>{
        const existing=await tx.get('SELECT * FROM doctor_payouts WHERE request_key=?',[key]);
        if(existing) {
          if(existing.doctor_id!==doctorId || existing.period_from!==period.from || existing.period_to!==period.to || existing.period_note!==note
            || (req.body.amount!==undefined && financeMoney(req.body.amount)!==existing.amount)
            || (req.body.cases_count!==undefined && Number(req.body.cases_count)!==existing.cases_count)) throw financeError(409,'مفتاح الطلب مستخدم لعملية مختلفة.');
          return {...existing,replayed:true};
        }
        const doctor=await tx.get("SELECT id,full_name,commission_type,commission_value FROM users WHERE id=? AND role='doctor'",[doctorId]);
        if(!doctor) throw financeError(404,'الطبيب غير موجود.');
        const cases=await unpaidDoctorCases(tx,doctorId,period);
        const computedCases = cases.map(row => ({ row, calc: computePerformingCaseCommission(doctor, row) }));
        const cents=computedCases.reduce((total, item)=>total+item.calc.cents,0), amount=cents/100;
        if(!cases.length || cents<=0) throw financeError(409,'لا توجد مستحقات موجبة غير مسوّاة ضمن الفترة.');
        if(req.body.amount!==undefined && financeMoney(req.body.amount)!==amount) throw financeError(409,'تغيرت المستحقات؛ حدّث الملخص قبل تأكيد الصرف.');
        if(req.body.cases_count!==undefined && (!Number.isInteger(req.body.cases_count) || req.body.cases_count!==cases.length)) throw financeError(409,'تغير عدد الحالات؛ حدّث الملخص.');
        const expense=await tx.run("INSERT INTO expenses(title,amount,category) VALUES (?,?,'مستحقات الأطباء')",[`صرف مستحقات ${doctor.full_name} — ${note || (period.from?period.from+' / '+period.to:'جميع الحالات غير المسوّاة')}`.slice(0,200),amount]);
        const payout=await tx.run(`INSERT INTO doctor_payouts(doctor_id,amount,cases_count,period_note,paid_by,expense_id,request_key,period_from,period_to)
          VALUES (?,?,?,?,?,?,?,?,?)`,[doctorId,amount,cases.length,note,req.user.id,expense.lastID,key,period.from,period.to]);
        for(const item of computedCases) await tx.run(`INSERT INTO doctor_payout_cases(study_id,payout_id,commission_type,commission_value,study_price,amount) VALUES (?,?,?,?,?,?)`,
          [item.row.id,payout.lastID,item.calc.commission_type,item.calc.commission_value,item.calc.effective_price,item.calc.cents/100]);
        return tx.get('SELECT * FROM doctor_payouts WHERE id=?',[payout.lastID]);
      });
      broadcastEvent('finance:updated',{kind:'payout',doctor_id:doctorId});
      res.status(result.replayed?200:201).json({...result,message:'تم تسجيل الصرف وخصمه كمصروف واحد في الخزينة.'});
    } catch(error) {financeFail(res,error,'تعذر صرف مستحقات الطبيب.');}
  });

  async function buildReferringDoctorsSummary(connection, period) {
    const contacts = await connection.all(
      `SELECT id, doctor_name AS name, whatsapp_phone AS phone, specialty, commission_type, commission_value FROM referring_doctor_contacts ORDER BY doctor_name COLLATE NOCASE ASC`
    );
    const byName = new Map();
    for (const c of contacts) {
      byName.set(String(c.name || '').trim().toLowerCase(), {
        id: c.id,
        name: c.name,
        phone: c.phone || '',
        specialty: c.specialty || '',
        commission_type: c.commission_type === 'fixed' ? 'fixed' : 'percentage',
        commission_value: Number(c.commission_value) || 0,
        cases_count: 0,
        total_revenue: 0,
        due_cents: 0
      });
    }

    const studyRows = await connection.all(
      `SELECT s.id, s.price, s.modality, s.study_name, s.created_at,
              s.package_id, pp.total_amount AS pkg_total_amount, pp.total_sessions AS pkg_total_sessions,
              p.referring_doctor,
              COALESCE(ep.referring_commission_percent, ep2.referring_commission_percent, 0) AS referring_service_percent,
              COALESCE(ep.referring_commission_fixed, ep2.referring_commission_fixed, 0) AS referring_service_fixed
       FROM studies s
       INNER JOIN patients p ON p.id = s.patient_id
       LEFT JOIN physio_packages pp ON pp.id = s.package_id
       LEFT JOIN exam_presets ep ON ep.id = s.preset_id
       LEFT JOIN exam_presets ep2 ON s.preset_id IS NULL AND ep2.id = (
         SELECT id FROM exam_presets WHERE modality = s.modality AND study_name = s.study_name ORDER BY id ASC LIMIT 1
       )
       WHERE s.status NOT IN ('cancelled', 'rescheduled')
         AND TRIM(COALESCE(p.referring_doctor, '')) != ''
         ${period.from ? "AND date(s.created_at,'localtime') BETWEEN ? AND ?" : ''}
       ORDER BY s.id ASC`,
      period.from ? [period.from, period.to] : []
    );

    for (const r of studyRows) {
      const rawName = String(r.referring_doctor || '').trim();
      if (!rawName) continue;
      const key = rawName.toLowerCase();
      let entry = byName.get(key);
      if (!entry) {
        entry = {
          id: null,
          name: rawName,
          phone: '',
          specialty: '',
          commission_type: 'percentage',
          commission_value: 0,
          cases_count: 0,
          total_revenue: 0,
          due_cents: 0
        };
        byName.set(key, entry);
      }
      const calc = computeReferringCaseCommission(entry, r);
      entry.cases_count += 1;
      entry.total_revenue = Math.round((entry.total_revenue + calc.effective_price) * 100) / 100;
      entry.due_cents += calc.cents;
    }

    return Array.from(byName.values()).map((entry) => ({
      id: entry.id,
      name: entry.name,
      phone: entry.phone,
      specialty: entry.specialty,
      commission_type: entry.commission_type,
      commission_value: entry.commission_value,
      cases_count: entry.cases_count,
      total_revenue: entry.total_revenue,
      due_amount: entry.due_cents / 100
    }));
  }

  app.get('/api/referring-doctors/commissions', requireRoles('admin'), async (req, res) => {
    try {
      const period = financePeriod(req.query);
      const referring_doctors = await db.withTransaction((tx) => buildReferringDoctorsSummary(tx, period));
      res.json({ referring_doctors, ...period });
    } catch (error) {
      financeFail(res, error, 'تعذر جلب عمولات الأطباء المحولين.');
    }
  });

  app.put('/api/referring-doctors/commission', requireRoles('admin'), async (req, res) => {
    try {
      const name = cleanText(req.body.name || '', 120);
      const phone = cleanText(req.body.phone || '', 40);
      const specialty = cleanText(req.body.specialty || '', 120);
      const type = req.body.commission_type;
      if (!name) throw financeError(400, 'اسم الطبيب المحول مطلوب.');
      if (!['percentage', 'fixed'].includes(type)) throw financeError(400, 'نوع العمولة غير صالح (percentage أو fixed).');
      const value = financeMoney(req.body.commission_value, 'قيمة العمولة');
      if ((type === 'percentage' && value > 100) || (type === 'fixed' && value > 1000000)) {
        throw financeError(400, 'النسبة بحد أقصى 100% والمبلغ الثابت بحد أقصى مليون.');
      }

      const saved = await db.withTransaction(async (tx) => {
        const existing = await tx.get(
          `SELECT * FROM referring_doctor_contacts WHERE doctor_name = ? COLLATE NOCASE LIMIT 1`,
          [name]
        );
        if (existing) {
          await tx.run(
            `UPDATE referring_doctor_contacts
             SET commission_type = ?, commission_value = ?,
                 whatsapp_phone = CASE WHEN ? != '' THEN ? ELSE whatsapp_phone END,
                 specialty = CASE WHEN ? != '' THEN ? ELSE specialty END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [type, value, phone, phone, specialty, specialty, existing.id]
          );
          return tx.get(`SELECT *, doctor_name AS name, whatsapp_phone AS phone FROM referring_doctor_contacts WHERE id = ?`, [existing.id]);
        }
        const ins = await tx.run(
          `INSERT INTO referring_doctor_contacts (doctor_name, whatsapp_phone, specialty, commission_type, commission_value)
           VALUES (?, ?, ?, ?, ?)`,
          [name, phone, specialty, type, value]
        );
        return tx.get(`SELECT *, doctor_name AS name, whatsapp_phone AS phone FROM referring_doctor_contacts WHERE id = ?`, [ins.lastID]);
      });

      broadcastEvent('finance:updated', { kind: 'referring_commission', name: saved.name });
      res.json({ ...saved, message: 'تم حفظ إعدادات عمولة الطبيب المحول بنجاح.' });
    } catch (error) {
      financeFail(res, error, 'تعذر حفظ عمولة الطبيب المحول.');
    }
  });

  async function buildCommissionStatementData(connection, query) {
    const kind = query.kind === 'referring' ? 'referring' : 'performing';
    const period = financePeriod(query);
    const periodLabel = period.from && period.to
      ? `${period.from} → ${period.to}`
      : 'كافة الفترات الزمنية';

    if (kind === 'performing') {
      const providerId = parsePositiveId(query.provider_id || query.doctor_id);
      if (!providerId) throw financeError(400, 'معرّف الطبيب / الأخصائي المنفذ مطلوب.');
      const doctor = await connection.get(
        `SELECT id, username, full_name, role, commission_type, commission_value FROM users WHERE id = ?`,
        [providerId]
      );
      if (!doctor) throw financeError(404, 'الطبيب / الأخصائي غير موجود.');

      const rows = await connection.all(
        `SELECT s.id, s.accession_number, s.modality, s.study_name, s.price, s.status, s.created_at,
                s.package_id, pp.total_amount AS pkg_total_amount, pp.total_sessions AS pkg_total_sessions,
                p.full_name AS patient_name, p.patient_code,
                COALESCE(ep.commission_percent, ep2.commission_percent, 0) AS service_commission_percent,
                COALESCE(ep.commission_fixed, ep2.commission_fixed, 0) AS service_commission_fixed,
                pc.amount AS settled_commission_amount, pc.payout_id, pc.commission_type AS settled_type, pc.commission_value AS settled_value
         FROM studies s
         INNER JOIN patients p ON p.id = s.patient_id
         LEFT JOIN physio_packages pp ON pp.id = s.package_id
         LEFT JOIN exam_presets ep ON ep.id = s.preset_id
         LEFT JOIN exam_presets ep2 ON s.preset_id IS NULL AND ep2.id = (
           SELECT id FROM exam_presets WHERE modality = s.modality AND study_name = s.study_name ORDER BY id ASC LIMIT 1
         )
         LEFT JOIN doctor_payout_cases pc ON pc.study_id = s.id
         WHERE COALESCE(s.performing_provider_id, s.assigned_doctor_id) = ?
           AND s.status = 'completed'
           ${period.from ? "AND date(s.created_at,'localtime') BETWEEN ? AND ?" : ''}
         ORDER BY s.id ASC`,
        period.from ? [providerId, period.from, period.to] : [providerId]
      );

      let totalRevenue = 0;
      let totalCommissionCents = 0;
      let settledCents = 0;
      let unpaidCents = 0;

      const items = rows.map((r) => {
        const calc = computePerformingCaseCommission(doctor, r);
        const isSettled = r.payout_id !== null && r.payout_id !== undefined;
        const commCents = isSettled ? Math.round(Number(r.settled_commission_amount || 0) * 100) : calc.cents;
        totalRevenue = Math.round((totalRevenue + calc.effective_price) * 100) / 100;
        totalCommissionCents += commCents;
        if (isSettled) settledCents += commCents;
        else unpaidCents += commCents;
        return {
          study_id: r.id,
          ref_code: r.accession_number || `#${r.id}`,
          date: String(r.created_at || '').slice(0, 10),
          patient_name: r.patient_name,
          patient_code: r.patient_code,
          modality: r.modality,
          service_name: r.study_name,
          service_price: calc.effective_price,
          rule_label: isSettled
            ? (r.settled_type === 'fixed' ? `${r.settled_value} ج.م (مُسوّى)` : `${r.settled_value}% (مُسوّى)`)
            : calc.rule_label,
          commission_amount: commCents / 100,
          settled: isSettled,
          payout_id: r.payout_id || null
        };
      });

      return {
        kind: 'performing',
        provider_id: doctor.id,
        subject_name: doctor.full_name,
        subject_role_label: 'طبيب / أخصائي منفذ',
        default_rule_label: doctor.commission_type === 'fixed' ? `${doctor.commission_value} ج.م` : `${doctor.commission_value}%`,
        period_label: periodLabel,
        from: period.from,
        to: period.to,
        items,
        cases_count: items.length,
        total_revenue: totalRevenue,
        total_commission: totalCommissionCents / 100,
        settled_amount: settledCents / 100,
        unpaid_amount: unpaidCents / 100
      };
    }

    const doctorName = cleanText(query.doctor_name || query.name || '', 120);
    if (!doctorName) throw financeError(400, 'اسم الطبيب المحول مطلوب.');
    const contact = await connection.get(
      `SELECT *, doctor_name AS name, whatsapp_phone AS phone FROM referring_doctor_contacts WHERE doctor_name = ? COLLATE NOCASE LIMIT 1`,
      [doctorName]
    ) || { name: doctorName, commission_type: 'percentage', commission_value: 0, phone: '', specialty: '' };

    const rows = await connection.all(
      `SELECT s.id, s.accession_number, s.modality, s.study_name, s.price, s.status, s.created_at,
              s.package_id, pp.total_amount AS pkg_total_amount, pp.total_sessions AS pkg_total_sessions,
              p.full_name AS patient_name, p.patient_code, p.referring_doctor,
              COALESCE(ep.referring_commission_percent, ep2.referring_commission_percent, 0) AS referring_service_percent,
              COALESCE(ep.referring_commission_fixed, ep2.referring_service_fixed_compat, ep2.referring_commission_fixed, 0) AS referring_service_fixed
       FROM studies s
       INNER JOIN patients p ON p.id = s.patient_id
       LEFT JOIN physio_packages pp ON pp.id = s.package_id
       LEFT JOIN exam_presets ep ON ep.id = s.preset_id
       LEFT JOIN (
         SELECT id, modality, study_name, referring_commission_percent, referring_commission_fixed, referring_commission_fixed AS referring_service_fixed_compat
         FROM exam_presets
       ) ep2 ON s.preset_id IS NULL AND ep2.id = (
         SELECT id FROM exam_presets WHERE modality = s.modality AND study_name = s.study_name ORDER BY id ASC LIMIT 1
       )
       WHERE s.status NOT IN ('cancelled', 'rescheduled')
         AND TRIM(COALESCE(p.referring_doctor, '')) = ? COLLATE NOCASE
         ${period.from ? "AND date(s.created_at,'localtime') BETWEEN ? AND ?" : ''}
       ORDER BY s.id ASC`,
      period.from ? [doctorName, period.from, period.to] : [doctorName]
    );

    let totalRevenue = 0;
    let totalCommissionCents = 0;
    const items = rows.map((r) => {
      const calc = computeReferringCaseCommission(contact, r);
      totalRevenue = Math.round((totalRevenue + calc.effective_price) * 100) / 100;
      totalCommissionCents += calc.cents;
      return {
        study_id: r.id,
        ref_code: r.accession_number || `#${r.id}`,
        date: String(r.created_at || '').slice(0, 10),
        patient_name: r.patient_name,
        patient_code: r.patient_code,
        modality: r.modality,
        service_name: r.study_name,
        service_price: calc.effective_price,
        rule_label: calc.rule_label,
        commission_amount: calc.cents / 100,
        settled: false,
        payout_id: null
      };
    });

    return {
      kind: 'referring',
      subject_name: contact.name || doctorName,
      subject_role_label: contact.specialty ? `طبيب محوّل (${contact.specialty})` : 'طبيب محوّل خارجي',
      default_rule_label: contact.commission_type === 'fixed' ? `${contact.commission_value || 0} ج.م` : `${contact.commission_value || 0}%`,
      period_label: periodLabel,
      from: period.from,
      to: period.to,
      items,
      cases_count: items.length,
      total_revenue: totalRevenue,
      total_commission: totalCommissionCents / 100,
      settled_amount: 0,
      unpaid_amount: totalCommissionCents / 100
    };
  }

  app.get('/api/commissions/statement', requireRoles('admin'), async (req, res) => {
    try {
      const statement = await db.withTransaction((tx) => buildCommissionStatementData(tx, req.query));
      res.json(statement);
    } catch (error) {
      financeFail(res, error, 'تعذر إنشاء كشف حساب المستحقات.');
    }
  });

  app.get('/api/commissions/statement-pdf', requireRoles('admin'), async (req, res) => {
    try {
      const statement = await db.withTransaction((tx) => buildCommissionStatementData(tx, req.query));
      const settings = await db.getCenterSettings();
      const qr = fs.existsSync(path.join(PUBLIC_DIR, 'qr.png')) ? path.join(PUBLIC_DIR, 'qr.png') : null;
      const letterhead = settings.use_custom_letterhead && settings.print_mode !== 'preprinted_paper'
        ? resolvePublicAssetFile(settings.letterhead_path)
        : null;
      const pdfBytes = await reportDocuments.renderCommissionStatementPdf(
        statement,
        settings,
        qr,
        resolvePublicAssetFile(settings.logo_path),
        letterhead
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `inline; filename="commission-statement-${statement.kind}.pdf"`);
      res.type('application/pdf').send(pdfBytes);
    } catch (error) {
      financeFail(res, error, 'تعذر تصدير كشف حساب المستحقات بصيغة PDF.');
    }
  });
  async function shiftSummary(connection, id) {
    return connection.get(`SELECT s.*,u.full_name AS employee_name,u.username,closer.full_name AS closed_by_name,
      COUNT(p.id) AS payments_count, COALESCE(ROUND(SUM(p.amount),2),0) AS collected_total,
      COALESCE(ROUND(SUM(CASE WHEN p.payment_method='Cash' THEN p.amount ELSE 0 END),2),0) AS cash_total,
      COALESCE(ROUND(SUM(CASE WHEN p.payment_method!='Cash' THEN p.amount ELSE 0 END),2),0) AS electronic_total
      FROM finance_shifts s JOIN users u ON u.id=s.employee_id LEFT JOIN users closer ON closer.id=s.closed_by
      LEFT JOIN (
        SELECT id, shift_id, amount, payment_method FROM study_payments
        UNION ALL
        SELECT id, shift_id, amount, payment_method FROM payments_ledger WHERE study_payment_id IS NULL
      ) p ON p.shift_id=s.id WHERE s.id=? GROUP BY s.id`,[id]);
  }
  app.get('/api/finance/shifts', requireRoles('admin'), async (req,res) => {
    try {
      const period=financePeriod(req.query),params=[],where=[];
      if(req.query.employee_id!==undefined) {
        const id=parsePositiveId(req.query.employee_id);if(!id) throw financeError(400,'معرّف الموظف غير صالح.');
        where.push('s.employee_id=?');params.push(id);
      }
      // Include every open shift even if opened before the selected date range.
      if(period.from) {where.push("(s.closed_at IS NULL OR date(s.closed_at,'localtime') BETWEEN ? AND ?)");params.push(period.from,period.to);}
      const result=await db.withTransaction(async tx=>{
        const ids=await tx.all(`SELECT s.id FROM finance_shifts s ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY s.id DESC`,params);
        const shifts=[];for(const row of ids) shifts.push(await shiftSummary(tx,row.id));
        const legacy=await tx.get("SELECT COUNT(*) AS payments_count,COALESCE(ROUND(SUM(amount),2),0) AS amount FROM study_payments WHERE kind IN ('legacy','legacy_refund')");
        return {shifts,legacy};
      });
      res.json({...result,...period,message:'الوردية تبدأ تلقائياً بأول حركة مالية وتستمر حتى التقفيل. الإجماليات كامل الوردية؛ التسليم نقدي فقط. الأرصدة السابقة للترحيل غير منسوبة لموظف.'});
    } catch(error) {financeFail(res,error,'تعذر جلب ملخص الورديات.');}
  });
  // Body: {handed_amount, expected_cash, payments_count, note?}.
  // expected_cash and payments_count must match the last GET /api/finance/shifts.
  app.post('/api/finance/shifts/:id/close', requireRoles('admin'), async (req,res) => {
    try {
      const id=parsePositiveId(req.params.id);if(!id) throw financeError(400,'معرّف الوردية غير صالح.');
      const handed=financeMoney(req.body.handed_amount,'النقدية المسلّمة'),note=cleanText(req.body.note,300);
      const result=await db.withTransaction(async tx=>{
        const shift=await shiftSummary(tx,id);if(!shift) throw financeError(404,'الوردية غير موجودة.');
        if(shift.closed_at) {
          if(shift.handed_amount===handed && shift.close_note===note) return {...shift,replayed:true};
          throw financeError(409,'تم تقفيل الوردية بالفعل؛ لا يمكن تغييرها.');
        }
        if(req.body.expected_cash===undefined || !Number.isFinite(Number(req.body.expected_cash)) || Math.round(Number(req.body.expected_cash)*100)!==Math.round(shift.cash_total*100)
          || !Number.isInteger(req.body.payments_count) || req.body.payments_count!==shift.payments_count) throw financeError(409,'تغيرت حركات الوردية؛ حدّث الملخص قبل التقفيل.');
        await tx.run(`UPDATE finance_shifts SET closed_at=CURRENT_TIMESTAMP,closed_by=?,expected_cash=?,handed_amount=?,difference=?,close_note=? WHERE id=? AND closed_at IS NULL`,
          [req.user.id,shift.cash_total,handed,Math.round((handed-shift.cash_total)*100)/100,note,id]);
        return shiftSummary(tx,id);
      });
      broadcastEvent('finance:updated',{kind:'shift',shift_id:id});
      res.json({...result,message:'تم تقفيل الوردية نهائياً. التحصيل التالي يبدأ وردية جديدة تلقائياً.'});
    } catch(error) {financeFail(res,error,'تعذر تقفيل الوردية.');}
  });

  // ─── Physiotherapy Packages & Attendance Wallet ─────────────────────────────

  function generateStandaloneReceiptCode(prefix = 'RCP-P') {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    return `${prefix}-${stamp}-${rand}`;
  }

  async function ensureOpenShiftForUser(tx, userId) {
    await tx.run(
      `INSERT INTO finance_shifts(employee_id)
       SELECT ? WHERE NOT EXISTS (SELECT 1 FROM finance_shifts WHERE employee_id = ? AND closed_at IS NULL)`,
      [userId, userId]
    );
    const shift = await tx.get(
      `SELECT id FROM finance_shifts WHERE employee_id = ? AND closed_at IS NULL`,
      [userId]
    );
    if (!shift) throw financeError(409, 'تعذر فتح وردية نشطة للموظف الحالي.');
    return shift.id;
  }

  function enrichPhysioPackage(pkg) {
    if (!pkg) return pkg;
    const remainingSessions = Number(pkg.remaining_sessions) || 0;
    const remainingAmount = Number(pkg.remaining_amount) || 0;
    const lowAlert = pkg.status === 'active' && remainingSessions <= 2;
    return {
      ...pkg,
      low_sessions_alert: lowAlert,
      low_sessions_message: lowAlert
        ? (remainingSessions === 0
          ? 'اكتملت جميع جلسات الباقة — يلزم تجديد الباقة للجلسات القادمة.'
          : `تنبيه: اقتربت الباقة من الانتهاء (متبقي ${remainingSessions} جلسة فقط).`)
        : '',
      has_unpaid_balance: remainingAmount > 0
    };
  }

  app.get('/api/physio/packages', requireAuth, async (req, res) => {
    try {
      const conditions = [];
      const params = [];
      if (req.query.patient_id) {
        const pid = parsePositiveId(req.query.patient_id);
        if (!pid) return res.status(400).json({ error: 'معرّف المريض غير صالح.' });
        conditions.push('pp.patient_id = ?');
        params.push(pid);
      }
      if (req.query.status && ['active', 'completed', 'cancelled'].includes(req.query.status)) {
        conditions.push('pp.status = ?');
        params.push(req.query.status);
      }
      if (req.query.low_only === '1') {
        conditions.push(`pp.status = 'active' AND pp.remaining_sessions <= 2`);
      }
      if (req.query.q) {
        const like = `%${cleanText(req.query.q, 100)}%`;
        conditions.push(`(p.full_name LIKE ? OR p.phone LIKE ? OR p.patient_code LIKE ? OR pp.package_code LIKE ? OR pp.package_name LIKE ?)`);
        params.push(like, like, like, like, like);
      }
      const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await db.all(
        `SELECT pp.*,
                p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                ce.name AS contracted_entity_name, ce.entity_type AS contracted_entity_type,
                u.full_name AS created_by_name
         FROM physio_packages pp
         INNER JOIN patients p ON p.id = pp.patient_id
         LEFT JOIN contracted_entities ce ON ce.id = pp.contracted_entity_id
         LEFT JOIN users u ON u.id = pp.created_by
         ${whereClause}
         ORDER BY pp.id DESC
         LIMIT 300`,
        params
      );
      res.json({ packages: rows.map(enrichPhysioPackage) });
    } catch (err) {
      financeFail(res, err, 'تعذر جلب باقات جلسات العلاج الطبيعي.');
    }
  });

  app.post('/api/physio/packages', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const licenseState = await db.getSystemLicenseState();
      if (!licenseState.is_active) {
        return res.status(403).json({
          error: licenseState.message || 'يلزم تفعيل ترخيص المنظومة على هذا الجهاز للمتابعة.',
          code: 'LICENSE_REQUIRED',
          hardware_id: licenseState.hardware_id
        });
      }
      if (!licenseState.capabilities || !licenseState.capabilities.physioRehab) {
        return res.status(403).json({
          error: `باقات جلسات العلاج الطبيعي غير متاحة ضمن ترخيص المنشأة الحالي (${licenseState.facility_mode_label_ar}).`,
          code: 'CAPABILITY_NOT_LICENSED'
        });
      }

      const package_name = cleanText(req.body.package_name, 200);
      if (!package_name) return res.status(400).json({ error: 'اسم باقة الجلسات مطلوب.' });
      const diagnosis_notes = cleanText(req.body.diagnosis_notes || '', 500);
      const total_sessions = parseInt(req.body.total_sessions, 10);
      if (!Number.isInteger(total_sessions) || total_sessions < 1 || total_sessions > 365) {
        return res.status(400).json({ error: 'عدد جلسات الباقة يجب أن يكون رقماً صحيحاً بين 1 و 365.' });
      }
      const total_amount = financeMoney(
        req.body.total_amount !== undefined && req.body.total_amount !== '' ? req.body.total_amount : req.body.price,
        'إجمالي قيمة الباقة'
      );
      const paid_amount = financeMoney(
        req.body.paid_amount !== undefined && req.body.paid_amount !== '' ? req.body.paid_amount : total_amount,
        'المبلغ المدفوع'
      );
      if (paid_amount > total_amount) {
        return res.status(400).json({ error: 'المبلغ المدفوع لا يمكن أن يزيد عن إجمالي قيمة الباقة.' });
      }
      const remaining_amount = Math.max(0, Math.round((total_amount - paid_amount) * 100) / 100);
      const payment_method = ALLOWED_PAYMENT_METHODS.includes(req.body.payment_method) ? req.body.payment_method : 'Cash';
      const rawEntityId = req.body.contracted_entity_id !== undefined && req.body.contracted_entity_id !== '' && req.body.contracted_entity_id !== null
        ? parsePositiveId(req.body.contracted_entity_id)
        : null;
      if (req.body.contracted_entity_id && !rawEntityId) {
        return res.status(400).json({ error: 'معرّف الجهة المتعاقدة غير صالح.' });
      }
      const debtor_type = rawEntityId ? 'entity' : (req.body.debtor_type === 'entity' ? 'entity' : 'patient');
      if (debtor_type === 'entity' && !rawEntityId) {
        return res.status(400).json({ error: 'يرجى اختيار الجهة المتعاقدة عند قيد المديونية على شركة أو طبيب.' });
      }
      const checkInNow = Boolean(req.body.check_in_now);

      const out = await db.withTransaction(async (tx) => {
        if (rawEntityId) {
          const entityExists = await tx.get(`SELECT id FROM contracted_entities WHERE id = ?`, [rawEntityId]);
          if (!entityExists) throw financeError(404, 'الجهة المتعاقدة غير موجودة.');
        }

        let patientId = req.body.patient_id ? parsePositiveId(req.body.patient_id) : null;
        if (req.body.patient_id && !patientId) throw financeError(400, 'معرّف المريض غير صالح.');

        if (patientId) {
          const existingPatient = await tx.get(`SELECT * FROM patients WHERE id = ?`, [patientId]);
          if (!existingPatient) throw financeError(404, 'المريض غير موجود.');
          const updatedDoc = req.body.referring_doctor !== undefined
            ? cleanText(req.body.referring_doctor, 120)
            : existingPatient.referring_doctor;
          const updatedPhone = req.body.phone !== undefined && cleanText(req.body.phone, 40)
            ? cleanText(req.body.phone, 40)
            : existingPatient.phone;
          await tx.run(`UPDATE patients SET referring_doctor = ?, phone = ? WHERE id = ?`, [updatedDoc, updatedPhone, patientId]);
        } else {
          const full_name = cleanText(req.body.full_name || req.body.patient_name, 150);
          if (!full_name) throw financeError(400, 'اسم المريض مطلوب لحجز الباقة.');
          const ageRaw = req.body.age ?? req.body.patient_age;
          let age = null;
          if (ageRaw !== undefined && ageRaw !== null && ageRaw !== '') {
            const parsedAge = parseInt(ageRaw, 10);
            if (Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 150) throw financeError(400, 'السن غير صالح.');
            age = parsedAge;
          }
          const gender = (req.body.gender || req.body.patient_gender) === 'أنثى' ? 'أنثى' : 'ذكر';
          const phone = cleanText(req.body.phone, 40);
          const referring_doctor = cleanText(req.body.referring_doctor, 120);
          const patient_code = await db.generatePatientCode(tx);
          const patRes = await tx.run(
            `INSERT INTO patients (patient_code, full_name, age, gender, phone, referring_doctor)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [patient_code, full_name, age, gender, phone, referring_doctor]
          );
          patientId = patRes.lastID;
        }

        const package_code = await db.generatePackageCode(tx);
        const used_sessions = checkInNow ? 1 : 0;
        const remaining_sessions = total_sessions - used_sessions;
        const pkgStatus = remaining_sessions === 0 ? 'completed' : 'active';

        const pkgRes = await tx.run(
          `INSERT INTO physio_packages (
            package_code, patient_id, package_name, diagnosis_notes,
            total_sessions, used_sessions, remaining_sessions,
            total_amount, paid_amount, remaining_amount,
            debtor_type, contracted_entity_id, status, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            package_code, patientId, package_name, diagnosis_notes,
            total_sessions, used_sessions, remaining_sessions,
            total_amount, paid_amount, remaining_amount,
            debtor_type, rawEntityId, pkgStatus, req.user.id
          ]
        );
        const packageId = pkgRes.lastID;

        let receipt = null;
        if (paid_amount > 0) {
          const shiftId = await ensureOpenShiftForUser(tx, req.user.id);
          const receiptNumber = generateStandaloneReceiptCode('RCP-P');
          const ledgerRes = await tx.run(
            `INSERT INTO payments_ledger (
              receipt_number, package_id, contracted_entity_id, debtor_type,
              amount, payment_method, entry_kind, collected_by, collected_by_name, shift_id, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'initial', ?, ?, ?, ?)`,
            [
              receiptNumber, packageId, rawEntityId, debtor_type,
              paid_amount, payment_method, req.user.id,
              req.user.full_name || req.user.username, shiftId,
              `دفعة حجز باقة: ${package_name}`
            ]
          );
          receipt = await tx.get(`SELECT * FROM payments_ledger WHERE id = ?`, [ledgerRes.lastID]);
        }

        let checkedInStudy = null;
        if (checkInNow) {
          const accession = await db.generateAccessionNumber(tx);
          const sessionLabel = `جلسة 1 من ${total_sessions}`;
          const studyName = `${package_name} — (${sessionLabel})`;
          const clinicalJson = sanitizeClinicalDataJson({
            department: 'physio',
            session_label: sessionLabel,
            physio_diagnosis: diagnosis_notes
          });
          const stRes = await tx.run(
            `INSERT INTO studies (
              accession_number, patient_id, modality, study_name,
              price, total_amount, original_price, discount_amount, paid_amount, remaining_amount,
              debtor_type, contracted_entity_id, package_id, payment_method, status, clinical_data_json, technician_notes
            ) VALUES (?, ?, 'PHYSIO', ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, 'waiting', ?, ?)`,
            [accession, patientId, studyName, debtor_type, rawEntityId, packageId, payment_method, clinicalJson, diagnosis_notes]
          );
          const uid = studyInstanceUidFor({ id: stRes.lastID, accession_number: accession });
          await tx.run(`UPDATE studies SET study_instance_uid = ? WHERE id = ?`, [uid, stRes.lastID]);
          await logStudyTransition(tx, { id: stRes.lastID, status: null }, req.user, 'waiting', 'register');
          checkedInStudy = await tx.get(
            `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                    pp.package_code, pp.package_name, pp.total_sessions AS package_total_sessions,
                    pp.used_sessions AS package_used_sessions, pp.remaining_sessions AS package_remaining_sessions,
                    pp.remaining_amount AS package_remaining_amount
             FROM studies s
             INNER JOIN patients p ON p.id = s.patient_id
             LEFT JOIN physio_packages pp ON pp.id = s.package_id
             WHERE s.id = ?`,
            [stRes.lastID]
          );
        }

        await db.createAuditLog({
          study_id: checkedInStudy ? checkedInStudy.id : null,
          action_type: 'edit',
          old_values: '{}',
          new_values: JSON.stringify({
            package_id: packageId,
            package_code,
            package_name,
            total_sessions,
            total_amount,
            paid_amount,
            remaining_amount,
            debtor_type,
            contracted_entity_id: rawEntityId
          }),
          reason: 'physio_package_created',
          changed_by: req.user.id,
          approved_by: null
        }, tx);

        const pkgRow = await tx.get(
          `SELECT pp.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                  ce.name AS contracted_entity_name, ce.entity_type AS contracted_entity_type
           FROM physio_packages pp
           INNER JOIN patients p ON p.id = pp.patient_id
           LEFT JOIN contracted_entities ce ON ce.id = pp.contracted_entity_id
           WHERE pp.id = ?`,
          [packageId]
        );
        return { package: enrichPhysioPackage(pkgRow), receipt, study: checkedInStudy ? attachStudyFolderMeta(checkedInStudy) : null };
      });

      broadcastEvent('physio:updated', { package_id: out.package.id });
      if (out.study) {
        broadcastEvent('study:created', {
          study_id: out.study.id,
          accession_number: out.study.accession_number,
          full_name: out.study.full_name,
          modality: 'PHYSIO',
          study_name: out.study.study_name,
          status: 'waiting'
        });
      }
      res.status(201).json({
        ...out,
        message: `تم حجز باقة (${out.package.package_name}) بنجاح — المتبقي ${out.package.remaining_sessions} جلسة.`
      });
    } catch (err) {
      financeFail(res, err, 'تعذر حجز باقة الجلسات.');
    }
  });

  app.post('/api/physio/packages/:id/check-in', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الباقة غير صالح.' });

      const licenseState = await db.getSystemLicenseState();
      if (!licenseState.is_active) {
        return res.status(403).json({
          error: licenseState.message || 'يلزم تفعيل ترخيص المنظومة للمتابعة.',
          code: 'LICENSE_REQUIRED',
          hardware_id: licenseState.hardware_id
        });
      }
      if (!licenseState.capabilities || !licenseState.capabilities.physioRehab) {
        return res.status(403).json({
          error: 'قسم العلاج الطبيعي غير مفعل في الترخيص الحالي.',
          code: 'CAPABILITY_NOT_LICENSED'
        });
      }

      const sessionNotes = cleanText(req.body.notes || '', 400);

      const out = await db.withTransaction(async (tx) => {
        const pkg = await tx.get(`SELECT * FROM physio_packages WHERE id = ?`, [id]);
        if (!pkg) throw financeError(404, 'باقة الجلسات غير موجودة.');
        if (pkg.status === 'cancelled') throw financeError(409, 'هذه الباقة ملغاة ولا يمكن خصم جلسات منها.');
        if (pkg.remaining_sessions <= 0 || pkg.status === 'completed') {
          throw financeError(409, 'تم استهلاك جميع جلسات الباقة بالكامل (الرصيد المتبقي 0 جلسة). يرجى حجز باقة جديدة.');
        }

        const newUsed = pkg.used_sessions + 1;
        const newRemaining = pkg.remaining_sessions - 1;
        const newStatus = newRemaining === 0 ? 'completed' : 'active';

        await tx.run(
          `UPDATE physio_packages
           SET used_sessions = ?, remaining_sessions = ?, status = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [newUsed, newRemaining, newStatus, id]
        );

        const accession = await db.generateAccessionNumber(tx);
        const sessionLabel = `جلسة ${newUsed} من ${pkg.total_sessions}`;
        const studyName = `${pkg.package_name} — (${sessionLabel})`;
        const clinicalJson = sanitizeClinicalDataJson({
          department: 'physio',
          session_label: sessionLabel,
          physio_diagnosis: pkg.diagnosis_notes || ''
        });
        let physioProviderId = null;
        if (req.body.performing_provider_id !== undefined && req.body.performing_provider_id !== '' && req.body.performing_provider_id !== null) {
          const parsedProv = parsePositiveId(req.body.performing_provider_id);
          if (!parsedProv) throw financeError(400, 'معرّف أخصائي العلاج الطبيعي غير صالح.');
          const provRow = await tx.get(`SELECT id FROM users WHERE id = ? AND role IN ('doctor', 'admin')`, [parsedProv]);
          if (!provRow) throw financeError(404, 'أخصائي العلاج الطبيعي غير موجود.');
          physioProviderId = parsedProv;
        }

        const stRes = await tx.run(
          `INSERT INTO studies (
            accession_number, patient_id, modality, study_name,
            price, total_amount, original_price, discount_amount, paid_amount, remaining_amount,
            debtor_type, contracted_entity_id, package_id, payment_method, status, clinical_data_json, technician_notes,
            performing_provider_id, assigned_doctor_id
          ) VALUES (?, ?, 'PHYSIO', ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, 'Cash', 'waiting', ?, ?, ?, ?)`,
          [
            accession, pkg.patient_id, studyName,
            pkg.debtor_type || 'patient', pkg.contracted_entity_id, pkg.id,
            clinicalJson, sessionNotes || pkg.diagnosis_notes || '',
            physioProviderId, physioProviderId
          ]
        );
        const uid = studyInstanceUidFor({ id: stRes.lastID, accession_number: accession });
        await tx.run(`UPDATE studies SET study_instance_uid = ? WHERE id = ?`, [uid, stRes.lastID]);
        await logStudyTransition(tx, { id: stRes.lastID, status: null }, req.user, 'waiting', 'register');

        await db.createAuditLog({
          study_id: stRes.lastID,
          action_type: 'edit',
          old_values: JSON.stringify({ used_sessions: pkg.used_sessions, remaining_sessions: pkg.remaining_sessions }),
          new_values: JSON.stringify({ package_id: pkg.id, package_code: pkg.package_code, used_sessions: newUsed, remaining_sessions: newRemaining }),
          reason: 'physio_session_checkin',
          changed_by: req.user.id,
          approved_by: null
        }, tx);

        const updatedPkg = await tx.get(
          `SELECT pp.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                  ce.name AS contracted_entity_name, ce.entity_type AS contracted_entity_type
           FROM physio_packages pp
           INNER JOIN patients p ON p.id = pp.patient_id
           LEFT JOIN contracted_entities ce ON ce.id = pp.contracted_entity_id
           WHERE pp.id = ?`,
          [id]
        );
        const createdStudy = await tx.get(
          `SELECT s.*, p.patient_code, p.full_name, p.age, p.gender, p.phone, p.referring_doctor,
                  pp.package_code, pp.package_name, pp.total_sessions AS package_total_sessions,
                  pp.used_sessions AS package_used_sessions, pp.remaining_sessions AS package_remaining_sessions,
                  pp.remaining_amount AS package_remaining_amount
           FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           LEFT JOIN physio_packages pp ON pp.id = s.package_id
           WHERE s.id = ?`,
          [stRes.lastID]
        );
        return {
          package: enrichPhysioPackage(updatedPkg),
          study: attachStudyFolderMeta(createdStudy)
        };
      });

      broadcastEvent('physio:updated', { package_id: out.package.id });
      broadcastEvent('study:created', {
        study_id: out.study.id,
        accession_number: out.study.accession_number,
        full_name: out.study.full_name,
        modality: 'PHYSIO',
        study_name: out.study.study_name,
        status: 'waiting'
      });

      const rem = out.package.remaining_sessions;
      const lowAlert = rem <= 2;
      res.status(201).json({
        ...out,
        low_sessions_alert: lowAlert,
        alert_message: rem === 0
          ? 'تنبيه: هذه آخر جلسة في الباقة (المتبقي 0 جلسة) — يرجى إخطار المريض بتجديد الباقة.'
          : (lowAlert ? `تنبيه: اقتربت الباقة من الانتهاء — متبقي ${rem} جلسة فقط!` : ''),
        message: `تم تسجيل حضور الجلسة (${out.package.used_sessions}/${out.package.total_sessions}) وإرسال الحالة لشاشة الأخصائي.`
      });
    } catch (err) {
      financeFail(res, err, 'تعذر تسجيل حضور الجلسة.');
    }
  });

  // ─── Unified Debts, Installments & Contracted Entities Ledger ───────────────


  app.get('/api/debts/open', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const debtorType = ['patient', 'entity'].includes(req.query.debtor_type) ? req.query.debtor_type : '';
      const entityId = req.query.contracted_entity_id ? parsePositiveId(req.query.contracted_entity_id) : null;
      const q = req.query.q ? `%${cleanText(req.query.q, 100)}%` : '';

      const studyConds = [`s.status NOT IN ('cancelled', 'rescheduled')`, `ROUND(s.remaining_amount, 2) > 0`];
      const studyParams = [];
      const pkgConds = [`pp.status != 'cancelled'`, `ROUND(pp.remaining_amount, 2) > 0`];
      const pkgParams = [];

      if (debtorType) {
        studyConds.push(`s.debtor_type = ?`);
        studyParams.push(debtorType);
        pkgConds.push(`pp.debtor_type = ?`);
        pkgParams.push(debtorType);
      }
      if (entityId) {
        studyConds.push(`s.contracted_entity_id = ?`);
        studyParams.push(entityId);
        pkgConds.push(`pp.contracted_entity_id = ?`);
        pkgParams.push(entityId);
      }
      if (q) {
        studyConds.push(`(p.full_name LIKE ? OR p.phone LIKE ? OR p.patient_code LIKE ? OR s.accession_number LIKE ? OR s.study_name LIKE ? OR COALESCE(ce.name, '') LIKE ?)`);
        studyParams.push(q, q, q, q, q, q);
        pkgConds.push(`(p.full_name LIKE ? OR p.phone LIKE ? OR p.patient_code LIKE ? OR pp.package_code LIKE ? OR pp.package_name LIKE ? OR COALESCE(ce.name, '') LIKE ?)`);
        pkgParams.push(q, q, q, q, q, q);
      }

      const items = await db.all(
        `SELECT * FROM (
          SELECT
            'study' AS item_type,
            s.id AS item_id,
            s.id AS study_id,
            NULL AS package_id,
            s.accession_number AS ref_code,
            s.modality,
            s.study_name AS service_name,
            CASE WHEN ROUND(s.total_amount, 2) > 0 THEN s.total_amount ELSE s.price END AS total_amount,
            s.paid_amount,
            s.remaining_amount,
            s.debtor_type,
            s.contracted_entity_id,
            ce.name AS contracted_entity_name,
            ce.entity_type AS contracted_entity_type,
            p.id AS patient_id,
            p.patient_code,
            p.full_name AS patient_name,
            p.phone AS patient_phone,
            s.created_at
          FROM studies s
          INNER JOIN patients p ON p.id = s.patient_id
          LEFT JOIN contracted_entities ce ON ce.id = s.contracted_entity_id
          WHERE ${studyConds.join(' AND ')}
          UNION ALL
          SELECT
            'package' AS item_type,
            pp.id AS item_id,
            NULL AS study_id,
            pp.id AS package_id,
            pp.package_code AS ref_code,
            'PHYSIO' AS modality,
            pp.package_name || ' (' || pp.used_sessions || '/' || pp.total_sessions || ' جلسة)' AS service_name,
            pp.total_amount,
            pp.paid_amount,
            pp.remaining_amount,
            pp.debtor_type,
            pp.contracted_entity_id,
            ce.name AS contracted_entity_name,
            ce.entity_type AS contracted_entity_type,
            p.id AS patient_id,
            p.patient_code,
            p.full_name AS patient_name,
            p.phone AS patient_phone,
            pp.created_at
          FROM physio_packages pp
          INNER JOIN patients p ON p.id = pp.patient_id
          LEFT JOIN contracted_entities ce ON ce.id = pp.contracted_entity_id
          WHERE ${pkgConds.join(' AND ')}
        )
        ORDER BY created_at DESC
        LIMIT 500`,
        [...studyParams, ...pkgParams]
      );

      const summaryRow = await db.get(
        `SELECT
          COALESCE(ROUND(SUM(CASE WHEN debtor_type = 'patient' THEN remaining_amount ELSE 0 END), 2), 0) AS patient_debts_total,
          COALESCE(SUM(CASE WHEN debtor_type = 'patient' THEN 1 ELSE 0 END), 0) AS patient_debts_count,
          COALESCE(ROUND(SUM(CASE WHEN debtor_type = 'entity' THEN remaining_amount ELSE 0 END), 2), 0) AS entity_claims_total,
          COALESCE(SUM(CASE WHEN debtor_type = 'entity' THEN 1 ELSE 0 END), 0) AS entity_claims_count
         FROM (
           SELECT debtor_type, remaining_amount FROM studies WHERE status NOT IN ('cancelled', 'rescheduled') AND ROUND(remaining_amount, 2) > 0
           UNION ALL
           SELECT debtor_type, remaining_amount FROM physio_packages WHERE status != 'cancelled' AND ROUND(remaining_amount, 2) > 0
         )`
      );

      res.json({
        items,
        summary: {
          patient_debts_total: Number(summaryRow?.patient_debts_total || 0),
          patient_debts_count: Number(summaryRow?.patient_debts_count || 0),
          entity_claims_total: Number(summaryRow?.entity_claims_total || 0),
          entity_claims_count: Number(summaryRow?.entity_claims_count || 0),
          total_open_receivables: Math.round(((Number(summaryRow?.patient_debts_total || 0)) + (Number(summaryRow?.entity_claims_total || 0))) * 100) / 100
        }
      });
    } catch (err) {
      financeFail(res, err, 'تعذر جلب سجل المديونيات المفتوحة.');
    }
  });

  app.post('/api/debts/collect', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const studyId = req.body.study_id ? parsePositiveId(req.body.study_id) : null;
      const packageId = req.body.package_id ? parsePositiveId(req.body.package_id) : null;
      if ((!studyId && !packageId) || (studyId && packageId)) {
        return res.status(400).json({ error: 'يرجى تحديد الفحص أو الباقة المراد تحصيل الدفعة لها.' });
      }

      const amount = financeMoney(req.body.amount, 'مبلغ الدفعة المحصلة');
      if (amount <= 0) return res.status(400).json({ error: 'مبلغ التحصيل يجب أن يكون أكبر من صفر.' });
      const payment_method = ALLOWED_PAYMENT_METHODS.includes(req.body.payment_method)
        ? req.body.payment_method
        : 'Cash';
      const notes = cleanText(req.body.notes || '', 300);

      const result = await db.withTransaction(async (tx) => {
        if (studyId) {
          const study = await tx.get(
            `SELECT s.*, p.full_name AS patient_name, p.patient_code, p.phone AS patient_phone,
                    ce.name AS contracted_entity_name
             FROM studies s
             INNER JOIN patients p ON p.id = s.patient_id
             LEFT JOIN contracted_entities ce ON ce.id = s.contracted_entity_id
             WHERE s.id = ?`,
            [studyId]
          );
          if (!study) throw financeError(404, 'الفحص غير موجود.');
          if (study.status === 'cancelled') throw financeError(409, 'لا يمكن تحصيل دفعة لفحص ملغى.');
          const currentRemaining = Math.round((Number(study.remaining_amount) || 0) * 100) / 100;
          if (currentRemaining <= 0) throw financeError(409, 'تم سداد هذا الفحص بالكامل مسبقاً.');
          if (amount > currentRemaining) {
            throw financeError(400, `مبلغ الدفعة (${amount}) يتجاوز المتبقي المستحق (${currentRemaining}).`);
          }

          const nextPaid = Math.round(((Number(study.paid_amount) || 0) + amount) * 100) / 100;
          const nextRemaining = Math.max(0, Math.round((currentRemaining - amount) * 100) / 100);

          // Updating studies.paid_amount atomically opens/uses req.user.id's active finance_shift,
          // appends to study_payments, and mirrors to payments_ledger via SQLite triggers.
          await tx.run(
            `UPDATE studies
             SET paid_amount = ?, remaining_amount = ?, payment_method = ?, collected_by = ?
             WHERE id = ?`,
            [nextPaid, nextRemaining, payment_method, req.user.id, studyId]
          );

          const ledgerEntry = await tx.get(
            `SELECT * FROM payments_ledger WHERE study_id = ? ORDER BY id DESC LIMIT 1`,
            [studyId]
          );

          await db.createAuditLog({
            study_id: studyId,
            action_type: 'edit',
            old_values: JSON.stringify({ paid_amount: study.paid_amount, remaining_amount: study.remaining_amount }),
            new_values: JSON.stringify({
              paid_amount: nextPaid,
              remaining_amount: nextRemaining,
              collected_installment: amount,
              payment_method,
              receipt_number: ledgerEntry ? ledgerEntry.receipt_number : null,
              shift_id: ledgerEntry ? ledgerEntry.shift_id : null,
              collector_name: req.user.full_name || req.user.username,
              notes
            }),
            reason: 'debt_installment_collected',
            changed_by: req.user.id,
            approved_by: null
          }, tx);

          return {
            item_type: 'study',
            receipt: {
              ...(ledgerEntry || {}),
              patient_name: study.patient_name,
              patient_code: study.patient_code,
              patient_phone: study.patient_phone,
              ref_code: study.accession_number,
              service_name: study.study_name,
              contracted_entity_name: study.contracted_entity_name || '',
              total_amount: Number(study.total_amount || study.price || 0),
              paid_amount_after: nextPaid,
              remaining_amount_after: nextRemaining,
              notes
            }
          };
        }

        // Package installment collection
        const pkg = await tx.get(
          `SELECT pp.*, p.full_name AS patient_name, p.patient_code, p.phone AS patient_phone,
                  ce.name AS contracted_entity_name
           FROM physio_packages pp
           INNER JOIN patients p ON p.id = pp.patient_id
           LEFT JOIN contracted_entities ce ON ce.id = pp.contracted_entity_id
           WHERE pp.id = ?`,
          [packageId]
        );
        if (!pkg) throw financeError(404, 'باقة الجلسات غير موجودة.');
        if (pkg.status === 'cancelled') throw financeError(409, 'لا يمكن تحصيل دفعة لباقة ملغاة.');
        const currentRemaining = Math.round((Number(pkg.remaining_amount) || 0) * 100) / 100;
        if (currentRemaining <= 0) throw financeError(409, 'تم سداد قيمة هذه الباقة بالكامل مسبقاً.');
        if (amount > currentRemaining) {
          throw financeError(400, `مبلغ الدفعة (${amount}) يتجاوز المتبقي على الباقة (${currentRemaining}).`);
        }

        const nextPaid = Math.round(((Number(pkg.paid_amount) || 0) + amount) * 100) / 100;
        const nextRemaining = Math.max(0, Math.round((currentRemaining - amount) * 100) / 100);
        const shiftId = await ensureOpenShiftForUser(tx, req.user.id);
        const receiptNumber = generateStandaloneReceiptCode('RCP-P');
        const entryKind = pkg.debtor_type === 'entity' ? 'entity_settlement' : 'installment';

        await tx.run(
          `UPDATE physio_packages
           SET paid_amount = ?, remaining_amount = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [nextPaid, nextRemaining, packageId]
        );

        const ledgerRes = await tx.run(
          `INSERT INTO payments_ledger (
            receipt_number, package_id, contracted_entity_id, debtor_type,
            amount, payment_method, entry_kind, collected_by, collected_by_name, shift_id, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            receiptNumber, packageId, pkg.contracted_entity_id, pkg.debtor_type || 'patient',
            amount, payment_method, entryKind, req.user.id,
            req.user.full_name || req.user.username, shiftId,
            notes || `تحصيل قسط باقة: ${pkg.package_name}`
          ]
        );
        const ledgerEntry = await tx.get(`SELECT * FROM payments_ledger WHERE id = ?`, [ledgerRes.lastID]);

        await db.createAuditLog({
          study_id: null,
          action_type: 'edit',
          old_values: JSON.stringify({ package_id: packageId, paid_amount: pkg.paid_amount, remaining_amount: pkg.remaining_amount }),
          new_values: JSON.stringify({
            package_id: packageId,
            package_code: pkg.package_code,
            paid_amount: nextPaid,
            remaining_amount: nextRemaining,
            collected_installment: amount,
            payment_method,
            receipt_number: receiptNumber,
            shift_id: shiftId,
            collector_name: req.user.full_name || req.user.username,
            notes
          }),
          reason: 'debt_installment_collected',
          changed_by: req.user.id,
          approved_by: null
        }, tx);

        return {
          item_type: 'package',
          receipt: {
            ...(ledgerEntry || {}),
            patient_name: pkg.patient_name,
            patient_code: pkg.patient_code,
            patient_phone: pkg.patient_phone,
            ref_code: pkg.package_code,
            service_name: pkg.package_name,
            contracted_entity_name: pkg.contracted_entity_name || '',
            total_amount: Number(pkg.total_amount || 0),
            paid_amount_after: nextPaid,
            remaining_amount_after: nextRemaining,
            notes
          }
        };
      });

      broadcastEvent('finance:updated', { kind: 'debt_collected', study_id: studyId, package_id: packageId });
      if (studyId) broadcastEvent('study:updated', { study_id: studyId });
      if (packageId) broadcastEvent('physio:updated', { package_id: packageId });

      res.status(201).json({
        ...result,
        message: `تم تحصيل دفعة بقيمة ${amount} ج.م بنجاح وإضافتها لوردية (${req.user.full_name || req.user.username}).`
      });
    } catch (err) {
      financeFail(res, err, 'تعذر تسجيل تحصيل الدفعة.');
    }
  });

  app.get('/api/debts/ledger', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const period = financePeriod(req.query);
      const conds = [`pl.entry_kind NOT IN ('legacy', 'legacy_refund')`];
      const params = [];
      if (period.from) {
        conds.push(`date(pl.created_at, 'localtime') BETWEEN ? AND ?`);
        params.push(period.from, period.to);
      }
      if (req.query.debtor_type && ['patient', 'entity'].includes(req.query.debtor_type)) {
        conds.push(`pl.debtor_type = ?`);
        params.push(req.query.debtor_type);
      }
      if (req.query.contracted_entity_id) {
        const eid = parsePositiveId(req.query.contracted_entity_id);
        if (!eid) return res.status(400).json({ error: 'معرّف الجهة غير صالح.' });
        conds.push(`pl.contracted_entity_id = ?`);
        params.push(eid);
      }

      const rows = await db.all(
        `SELECT pl.*,
                COALESCE(u.full_name, pl.collected_by_name) AS collector_full_name,
                COALESCE(s.accession_number, pp.package_code) AS ref_code,
                COALESCE(s.study_name, pp.package_name) AS service_name,
                p.full_name AS patient_name,
                p.patient_code,
                ce.name AS contracted_entity_name
         FROM payments_ledger pl
         LEFT JOIN users u ON u.id = pl.collected_by
         LEFT JOIN studies s ON s.id = pl.study_id
         LEFT JOIN physio_packages pp ON pp.id = pl.package_id
         LEFT JOIN patients p ON p.id = COALESCE(s.patient_id, pp.patient_id)
         LEFT JOIN contracted_entities ce ON ce.id = pl.contracted_entity_id
         WHERE ${conds.join(' AND ')}
         ORDER BY pl.id DESC
         LIMIT 300`,
        params
      );

      const periodSum = await db.get(
        `SELECT COALESCE(ROUND(SUM(pl.amount), 2), 0) AS collected_total,
                COUNT(*) AS movements_count
         FROM payments_ledger pl
         WHERE ${conds.join(' AND ')}`,
        params
      );

      const openSummary = await db.get(
        `SELECT
          COALESCE(ROUND(SUM(CASE WHEN debtor_type = 'patient' THEN remaining_amount ELSE 0 END), 2), 0) AS patient_debts_total,
          COALESCE(ROUND(SUM(CASE WHEN debtor_type = 'entity' THEN remaining_amount ELSE 0 END), 2), 0) AS entity_claims_total
         FROM (
           SELECT debtor_type, remaining_amount FROM studies WHERE status NOT IN ('cancelled', 'rescheduled') AND ROUND(remaining_amount, 2) > 0
           UNION ALL
           SELECT debtor_type, remaining_amount FROM physio_packages WHERE status != 'cancelled' AND ROUND(remaining_amount, 2) > 0
         )`
      );

      const auditLogs = await db.all(
        `SELECT sal.*, u.full_name AS changed_by_name
         FROM study_audit_logs sal
         LEFT JOIN users u ON u.id = sal.changed_by
         WHERE sal.reason IN ('debt_installment_collected', 'entity_claim_settled', 'physio_package_created', 'physio_session_checkin')
         ORDER BY sal.id DESC
         LIMIT 150`
      );

      res.json({
        ledger: rows,
        summary: {
          collected_in_period: Number(periodSum?.collected_total || 0),
          movements_count: Number(periodSum?.movements_count || 0),
          patient_debts_total: Number(openSummary?.patient_debts_total || 0),
          entity_claims_total: Number(openSummary?.entity_claims_total || 0)
        },
        audit_logs: auditLogs
      });
    } catch (err) {
      financeFail(res, err, 'تعذر جلب دفتر حركات التحصيل والمديونيات.');
    }
  });

  async function buildContractedEntityStatement(connection, entityId, period) {
    const entity = await connection.get(`SELECT * FROM contracted_entities WHERE id = ?`, [entityId]);
    if (!entity) throw financeError(404, 'الجهة المتعاقدة غير موجودة.');

    const studyDateSql = period.from ? `AND date(s.created_at, 'localtime') BETWEEN ? AND ?` : '';
    const pkgDateSql = period.from ? `AND date(pp.created_at, 'localtime') BETWEEN ? AND ?` : '';
    const itemParams = period.from
      ? [entityId, period.from, period.to, entityId, period.from, period.to]
      : [entityId, entityId];

    const items = await connection.all(
      `SELECT * FROM (
        SELECT
          'study' AS item_type,
          s.id AS item_id,
          s.accession_number AS ref_code,
          p.full_name AS patient_name,
          p.patient_code,
          s.study_name AS service_name,
          s.modality,
          CASE WHEN ROUND(s.total_amount, 2) > 0 THEN s.total_amount ELSE s.price END AS total_amount,
          s.paid_amount,
          s.remaining_amount,
          s.created_at
        FROM studies s
        INNER JOIN patients p ON p.id = s.patient_id
        WHERE s.contracted_entity_id = ? AND s.status NOT IN ('cancelled', 'rescheduled') ${studyDateSql}
        UNION ALL
        SELECT
          'package' AS item_type,
          pp.id AS item_id,
          pp.package_code AS ref_code,
          p.full_name AS patient_name,
          p.patient_code,
          pp.package_name || ' (' || pp.total_sessions || ' جلسة)' AS service_name,
          'PHYSIO' AS modality,
          pp.total_amount,
          pp.paid_amount,
          pp.remaining_amount,
          pp.created_at
        FROM physio_packages pp
        INNER JOIN patients p ON p.id = pp.patient_id
        WHERE pp.contracted_entity_id = ? AND pp.status != 'cancelled' ${pkgDateSql}
      )
      ORDER BY created_at ASC, item_type ASC, item_id ASC`,
      itemParams
    );

    const payDateSql = period.from ? `AND date(pl.created_at, 'localtime') BETWEEN ? AND ?` : '';
    const payments = await connection.all(
      `SELECT pl.*, COALESCE(u.full_name, pl.collected_by_name) AS collector_name
       FROM payments_ledger pl
       LEFT JOIN users u ON u.id = pl.collected_by
       WHERE pl.contracted_entity_id = ? ${payDateSql}
       ORDER BY pl.id DESC`,
      period.from ? [entityId, period.from, period.to] : [entityId]
    );

    const total_amount = Math.round(items.reduce((acc, r) => acc + (Number(r.total_amount) || 0), 0) * 100) / 100;
    const paid_amount = Math.round(items.reduce((acc, r) => acc + (Number(r.paid_amount) || 0), 0) * 100) / 100;
    const remaining_amount = Math.round(items.reduce((acc, r) => acc + (Number(r.remaining_amount) || 0), 0) * 100) / 100;
    const open_items_count = items.filter(r => Number(r.remaining_amount) > 0).length;

    return {
      entity,
      from: period.from,
      to: period.to,
      items,
      payments,
      total_amount,
      paid_amount,
      remaining_amount,
      open_items_count
    };
  }

  app.get('/api/debts/entities/:id/statement', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الجهة غير صالح.' });
      const period = financePeriod(req.query);
      const statement = await db.withTransaction(tx => buildContractedEntityStatement(tx, id, period));
      res.json(statement);
    } catch (err) {
      financeFail(res, err, 'تعذر جلب كشف حساب الجهة المتعاقدة.');
    }
  });

  app.get('/api/debts/entities/:id/claim-pdf', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الجهة غير صالح.' });
      const period = financePeriod(req.query);
      const statement = await db.withTransaction(tx => buildContractedEntityStatement(tx, id, period));
      const settings = await db.getCenterSettings();
      const qr = settings.social_qr_mode !== 'disabled' && settings.social_qr_path ? resolvePublicAssetFile(settings.social_qr_path) : null;
      const letterhead = settings.use_custom_letterhead && settings.print_mode !== 'preprinted_paper'
        ? resolvePublicAssetFile(settings.letterhead_path)
        : null;
      const pdfBytes = await reportDocuments.renderEntityClaimPdf(
        statement.entity,
        statement,
        settings,
        qr,
        resolvePublicAssetFile(settings.logo_path),
        letterhead
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `inline; filename="entity-claim-${id}.pdf"`);
      res.type('application/pdf').send(pdfBytes);
    } catch (err) {
      financeFail(res, err, 'تعذر تصدير مطالبة الجهة المتعاقدة بصيغة PDF.');
    }
  });

  app.post('/api/debts/entities/:id/settle', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف الجهة غير صالح.' });
      const period = financePeriod(req.body || {});
      const amount = financeMoney(req.body.amount, 'مبلغ السداد');
      if (amount <= 0) return res.status(400).json({ error: 'مبلغ السداد يجب أن يكون أكبر من صفر.' });
      const payment_method = ALLOWED_PAYMENT_METHODS.includes(req.body.payment_method)
        ? req.body.payment_method
        : 'Cash';
      const notes = cleanText(req.body.notes || '', 300);

      const out = await db.withTransaction(async (tx) => {
        const statement = await buildContractedEntityStatement(tx, id, period);
        const openItems = statement.items.filter(r => Math.round((Number(r.remaining_amount) || 0) * 100) > 0);
        if (!openItems.length) {
          throw financeError(409, 'لا توجد مطالبات مفتوحة غير مسددة لهذه الجهة ضمن الفترة المحددة.');
        }
        if (amount > statement.remaining_amount) {
          throw financeError(400, `مبلغ السداد (${amount}) يتجاوز إجمالي المطالبة المفتوحة (${statement.remaining_amount}).`);
        }

        let leftToAllocate = Math.round(amount * 100) / 100;
        const settledAllocations = [];
        let shiftId = null;

        for (const item of openItems) {
          if (leftToAllocate <= 0) break;
          const itemDue = Math.round((Number(item.remaining_amount) || 0) * 100) / 100;
          const applied = Math.min(leftToAllocate, itemDue);
          if (applied <= 0) continue;

          const nextPaid = Math.round(((Number(item.paid_amount) || 0) + applied) * 100) / 100;
          const nextRemaining = Math.max(0, Math.round((itemDue - applied) * 100) / 100);

          if (item.item_type === 'study') {
            await tx.run(
              `UPDATE studies
               SET paid_amount = ?, remaining_amount = ?, payment_method = ?, collected_by = ?
               WHERE id = ?`,
              [nextPaid, nextRemaining, payment_method, req.user.id, item.item_id]
            );
            const ledgerRow = await tx.get(
              `SELECT receipt_number, shift_id FROM payments_ledger WHERE study_id = ? ORDER BY id DESC LIMIT 1`,
              [item.item_id]
            );
            if (ledgerRow && ledgerRow.shift_id) shiftId = ledgerRow.shift_id;
            settledAllocations.push({
              item_type: 'study',
              item_id: item.item_id,
              ref_code: item.ref_code,
              applied,
              receipt_number: ledgerRow ? ledgerRow.receipt_number : null
            });
          } else {
            if (!shiftId) shiftId = await ensureOpenShiftForUser(tx, req.user.id);
            const receiptNumber = generateStandaloneReceiptCode('RCP-E');
            await tx.run(
              `UPDATE physio_packages
               SET paid_amount = ?, remaining_amount = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [nextPaid, nextRemaining, item.item_id]
            );
            await tx.run(
              `INSERT INTO payments_ledger (
                receipt_number, package_id, contracted_entity_id, debtor_type,
                amount, payment_method, entry_kind, collected_by, collected_by_name, shift_id, notes
              ) VALUES (?, ?, ?, 'entity', ?, ?, 'entity_settlement', ?, ?, ?, ?)`,
              [
                receiptNumber, item.item_id, id, applied, payment_method,
                req.user.id, req.user.full_name || req.user.username, shiftId,
                notes || `سداد مطالبة جهة متعاقدة: ${statement.entity.name}`
              ]
            );
            settledAllocations.push({
              item_type: 'package',
              item_id: item.item_id,
              ref_code: item.ref_code,
              applied,
              receipt_number: receiptNumber
            });
          }

          leftToAllocate = Math.max(0, Math.round((leftToAllocate - applied) * 100) / 100);
        }

        await db.createAuditLog({
          study_id: null,
          action_type: 'edit',
          old_values: JSON.stringify({ entity_id: id, entity_name: statement.entity.name, previous_due: statement.remaining_amount }),
          new_values: JSON.stringify({
            entity_id: id,
            entity_name: statement.entity.name,
            settled_amount: amount,
            remaining_after: Math.max(0, Math.round((statement.remaining_amount - amount) * 100) / 100),
            payment_method,
            shift_id: shiftId,
            collector_name: req.user.full_name || req.user.username,
            allocations: settledAllocations,
            notes
          }),
          reason: 'entity_claim_settled',
          changed_by: req.user.id,
          approved_by: req.user.id
        }, tx);

        const updatedStatement = await buildContractedEntityStatement(tx, id, period);
        return { statement: updatedStatement, settled_amount: amount, allocations: settledAllocations };
      });

      broadcastEvent('finance:updated', { kind: 'entity_settled', entity_id: id });
      res.status(201).json({
        ...out,
        message: `تم تسجيل سداد دفعة بقيمة ${amount} ج.م من (${out.statement.entity.name}) بنجاح.`
      });
    } catch (err) {
      financeFail(res, err, 'تعذر تسجيل سداد مطالبة الجهة المتعاقدة.');
    }
  });

  // ─── Expenses CRUD ──────────────────────────────────────────────────────────

  app.get('/api/expenses', requireRoles('admin'), async (req, res) => {
    try {
      const conditions = [];
      const params = [];

      if (req.query.date === 'today') {
        conditions.push(`date(created_at, 'localtime') = date('now', 'localtime')`);
      } else if (req.query.date === 'month') {
        conditions.push(`strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')`);
      } else if (req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)) {
        conditions.push(`date(created_at, 'localtime') = ?`);
        params.push(req.query.date);
      }

      if (req.query.category) {
        conditions.push(`category = ?`);
        params.push(cleanText(req.query.category, 80));
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = await db.all(
        `SELECT expenses.*, (SELECT id FROM doctor_payouts WHERE expense_id=expenses.id) AS doctor_payout_id
         FROM expenses ${whereClause} ORDER BY id DESC LIMIT 500`,
        params
      );
      res.json(rows);
    } catch (err) {
      console.error('GET /api/expenses error:', err);
      res.status(500).json({ error: 'تعذر جلب المصروفات.' });
    }
  });

  app.post('/api/expenses', requireRoles('admin'), async (req, res) => {
    try {
      const title = cleanText(req.body.title, 200);
      const amount = parseNonNegativeNumber(req.body.amount, null);
      const category = cleanText(req.body.category, 80) || 'عام';

      if (!title) return res.status(400).json({ error: 'بيان المصروف مطلوب.' });
      if (amount === null || amount <= 0) {
        return res.status(400).json({ error: 'مبلغ المصروف يجب أن يكون أكبر من صفر.' });
      }

      const result = await db.run(
        `INSERT INTO expenses (title, amount, category) VALUES (?, ?, ?)`,
        [title, amount, category]
      );
      const created = await db.get(`SELECT * FROM expenses WHERE id = ?`, [result.lastID]);
      res.status(201).json(created);
    } catch (err) {
      console.error('POST /api/expenses error:', err);
      res.status(500).json({ error: 'تعذر تسجيل المصروف.' });
    }
  });

  app.put('/api/expenses/:id', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المصروف غير صالح.' });

      const existing = await db.get(`SELECT * FROM expenses WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'المصروف غير موجود.' });

      const title = req.body.title !== undefined ? cleanText(req.body.title, 200) : existing.title;
      const amount = req.body.amount !== undefined ? parseNonNegativeNumber(req.body.amount, null) : existing.amount;
      const category = req.body.category !== undefined ? (cleanText(req.body.category, 80) || 'عام') : existing.category;

      if (!title) return res.status(400).json({ error: 'بيان المصروف مطلوب.' });
      if (amount === null || amount <= 0) return res.status(400).json({ error: 'مبلغ المصروف غير صالح.' });

      await db.run(
        `UPDATE expenses SET title = ?, amount = ?, category = ? WHERE id = ?`,
        [title, amount, category, id]
      );
      const updated = await db.get(`SELECT * FROM expenses WHERE id = ?`, [id]);
      res.json(updated);
    } catch (err) {
      console.error('PUT /api/expenses/:id error:', err);
      financeFail(res, err, 'تعذر تحديث المصروف.');
    }
  });

  app.delete('/api/expenses/:id', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المصروف غير صالح.' });

      const result = await db.run(`DELETE FROM expenses WHERE id = ?`, [id]);
      if (result.changes === 0) return res.status(404).json({ error: 'المصروف غير موجود.' });
      res.json({ message: 'تم حذف المصروف بنجاح.' });
    } catch (err) {
      console.error('DELETE /api/expenses/:id error:', err);
      financeFail(res, err, 'تعذر حذف المصروف.');
    }
  });

  // ─── Daily Expenses (recorded by secretary, managed by manager) ──────────────

  app.get('/api/daily-expenses', requireAuth, async (req, res) => {
    try {
      const date = cleanText(req.query.date, 30);
      if (date && !isValidDateString(date)) {
        return res.status(400).json({ error: 'تاريخ المصروفات يجب أن يكون بصيغة YYYY-MM-DD.' });
      }
      const day = date || getTodayDateString();
      const rows = await db.listExpenses(day);
      const totals = await db.getDailyExpensesTotal(day);
      res.json({ expenses: rows, total: totals.total, count: totals.count });
    } catch (err) {
      console.error('GET /api/daily-expenses error:', err);
      res.status(500).json({ error: 'تعذر جلب المصروفات اليومية.' });
    }
  });

  app.post('/api/daily-expenses', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const amount = parseNonNegativeNumber(req.body.amount, null);
      if (amount === null || amount <= 0) {
        return res.status(400).json({ error: 'مبلغ المصروف يجب أن يكون رقماً أكبر من صفر.' });
      }
      const rawCategory = cleanText(req.body.category, 60);
      const category = rawCategory || 'أخرى';
      if (!ALLOWED_EXPENSE_CATEGORIES.includes(category)) {
        return res.status(400).json({ error: 'بند المصروف غير صالح.' });
      }
      const description = cleanText(req.body.description || req.body.reason || '', 300);
      const expense_date = cleanText(req.body.expense_date, 30) || getTodayDateString();
      if (!isValidDateString(expense_date)) {
        return res.status(400).json({ error: 'تاريخ المصروف غير صالح.' });
      }
      const openShift = await db.get(
        `SELECT id FROM finance_shifts WHERE employee_id = ? AND closed_at IS NULL ORDER BY id DESC LIMIT 1`,
        [req.user.id]
      );
      const recordedBy = cleanText(req.body.employee_name || '', 120) || (req.user.full_name || req.user.username);

      const created = await db.createExpense({
        amount,
        category,
        description,
        recorded_by: recordedBy,
        employee_id: req.user.id,
        shift_id: openShift ? openShift.id : null,
        expense_kind: req.body.expense_kind === 'general' ? 'general' : 'petty_cash',
        expense_date
      });

      broadcastEvent('expense:created', {
        expense_id: created.id,
        amount,
        category,
        expense_date,
        shift_id: openShift ? openShift.id : null
      });
      res.status(201).json({ message: 'تم تسجيل المصروف النثري بنجاح.', expense: created });
    } catch (err) {
      console.error('POST /api/daily-expenses error:', err);
      financeFail(res, err, 'تعذر تسجيل المصروف.');
    }
  });

  async function buildShiftZReport(connection, targetShiftId, currentUser) {
    let shift = null;
    if (targetShiftId) {
      shift = await connection.get(
        `SELECT s.*, u.full_name AS employee_name, u.username, closer.full_name AS closed_by_name
         FROM finance_shifts s
         JOIN users u ON u.id = s.employee_id
         LEFT JOIN users closer ON closer.id = s.closed_by
         WHERE s.id = ?`,
        [targetShiftId]
      );
      if (!shift) throw financeError(404, 'الوردية غير موجودة.');
      if (currentUser.role !== 'admin' && Number(shift.employee_id) !== Number(currentUser.id)) {
        throw financeError(403, 'لا يمكنك عرض تقرير تقفيل وردية تخص موظفاً آخر.');
      }
    } else {
      shift = await connection.get(
        `SELECT s.*, u.full_name AS employee_name, u.username, closer.full_name AS closed_by_name
         FROM finance_shifts s
         JOIN users u ON u.id = s.employee_id
         LEFT JOIN users closer ON closer.id = s.closed_by
         WHERE s.employee_id = ? AND s.closed_at IS NULL
         ORDER BY s.id DESC LIMIT 1`,
        [currentUser.id]
      );
    }

    const today = getTodayDateString();
    const byPaymentMethod = {};
    for (const pm of ALLOWED_PAYMENT_METHODS) {
      byPaymentMethod[pm] = { count: 0, amount: 0 };
    }

    let movements = [];
    if (shift) {
      movements = await connection.all(
        `SELECT id, amount, payment_method, kind, created_at FROM (
           SELECT id, amount, payment_method,
             CASE
               WHEN kind IN ('refund', 'legacy_refund') THEN 'refund'
               WHEN (SELECT COUNT(*) FROM study_payments sp2 WHERE sp2.study_id = study_payments.study_id AND sp2.id < study_payments.id AND sp2.amount > 0) > 0 THEN 'installment'
               ELSE 'initial'
             END AS kind,
             created_at
           FROM study_payments WHERE shift_id = ?
           UNION ALL
           SELECT id, amount, payment_method, entry_kind AS kind, created_at
           FROM payments_ledger WHERE study_payment_id IS NULL AND shift_id = ?
         ) ORDER BY created_at ASC, id ASC`,
        [shift.id, shift.id]
      );
    }

    let cashInitial = 0;
    let cashDebtInstallments = 0;
    let cashRefunds = 0;
    let grossTotal = 0;

    for (const m of movements) {
      const pm = byPaymentMethod[m.payment_method] ? m.payment_method : 'Cash';
      const amt = Number(m.amount) || 0;
      byPaymentMethod[pm].count += 1;
      byPaymentMethod[pm].amount = Math.round((byPaymentMethod[pm].amount + amt) * 100) / 100;
      grossTotal = Math.round((grossTotal + amt) * 100) / 100;
      if (pm === 'Cash') {
        if (amt < 0 || m.kind === 'refund') {
          cashRefunds = Math.round((cashRefunds + amt) * 100) / 100;
        } else if (m.kind === 'installment' || m.kind === 'entity_settlement') {
          cashDebtInstallments = Math.round((cashDebtInstallments + amt) * 100) / 100;
        } else {
          cashInitial = Math.round((cashInitial + amt) * 100) / 100;
        }
      }
    }

    let pettyCashItems = [];
    if (shift) {
      const closeFilter = shift.closed_at ? 'AND created_at <= ?' : '';
      const params = shift.closed_at
        ? [shift.id, shift.employee_id, shift.opened_at, shift.closed_at]
        : [shift.id, shift.employee_id, shift.opened_at];
      pettyCashItems = await connection.all(
        `SELECT * FROM daily_expenses
         WHERE shift_id = ?
            OR (shift_id IS NULL AND employee_id = ? AND created_at >= ? ${closeFilter})
         ORDER BY id DESC`,
        params
      );
    } else {
      pettyCashItems = await connection.all(
        `SELECT * FROM daily_expenses
         WHERE expense_date = ? AND (employee_id = ? OR recorded_by = ?)
         ORDER BY id DESC`,
        [today, currentUser.id, currentUser.full_name || currentUser.username]
      );
    }

    const pettyCashTotal = Math.round(pettyCashItems.reduce((s, r) => s + (Number(r.amount) || 0), 0) * 100) / 100;
    const grossCash = byPaymentMethod.Cash ? byPaymentMethod.Cash.amount : 0;
    const electronicTotal = Math.round((grossTotal - grossCash) * 100) / 100;
    const netDrawerCash = Math.round((grossCash - pettyCashTotal) * 100) / 100;

    return {
      has_open_shift: Boolean(shift && !shift.closed_at),
      shift: shift ? {
        id: shift.id,
        employee_id: shift.employee_id,
        employee_name: shift.employee_name,
        opened_at: shift.opened_at,
        closed_at: shift.closed_at || null,
        closed_by_name: shift.closed_by_name || null,
        handed_amount: shift.handed_amount ?? null,
        difference: shift.difference ?? null,
        close_note: shift.close_note || ''
      } : {
        id: null,
        employee_id: currentUser.id,
        employee_name: currentUser.full_name || currentUser.username,
        opened_at: null,
        closed_at: null
      },
      date: today,
      payments_count: movements.length,
      total_collections: grossTotal,
      electronic_total: electronicTotal,
      by_payment_method: byPaymentMethod,
      cash_breakdown: {
        cash_initial: cashInitial,
        cash_debt_installments: cashDebtInstallments,
        cash_refunds: cashRefunds,
        gross_cash: grossCash,
        petty_cash_total: pettyCashTotal,
        net_drawer_cash: netDrawerCash
      },
      petty_cash_items: pettyCashItems,
      petty_cash_total: pettyCashTotal,
      net_drawer_cash: netDrawerCash
    };
  }

  app.get('/api/shifts/z-report', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const shiftId = req.query.shift_id ? parsePositiveId(req.query.shift_id) : null;
      if (req.query.shift_id && !shiftId) return res.status(400).json({ error: 'معرّف الوردية غير صالح.' });
      const report = await db.withTransaction((tx) => buildShiftZReport(tx, shiftId, req.user));
      res.setHeader('Cache-Control', 'no-store');
      res.json(report);
    } catch (err) {
      financeFail(res, err, 'تعذر تحميل تقرير تقفيل الوردية (Z-Report).');
    }
  });

  app.post('/api/shifts/handover-close', requireRoles('reception', 'admin'), requireManagerPin, async (req, res) => {
    try {
      const requestedShiftId = req.body.shift_id ? parsePositiveId(req.body.shift_id) : null;
      const handed = financeMoney(req.body.handed_amount, 'النقدية الفعلية المسلّمة بالدرج');
      const userNote = cleanText(req.body.note || '', 220);

      const out = await db.withTransaction(async (tx) => {
        const zReport = await buildShiftZReport(tx, requestedShiftId, req.user);
        if (!zReport.shift || !zReport.shift.id) {
          throw financeError(409, 'لا توجد وردية مفتوحة حالياً لتقفيلها.');
        }
        const shift = await shiftSummary(tx, zReport.shift.id);
        if (!shift) throw financeError(404, 'الوردية غير موجودة.');
        if (shift.closed_at) throw financeError(409, 'تم تقفيل هذه الوردية بالفعل.');

        const pettyNote = zReport.petty_cash_total > 0
          ? `[مصروفات نثرية: ${zReport.petty_cash_total} ج.م | صافي الدرج المتوقع: ${zReport.net_drawer_cash} ج.م]`
          : '';
        const combinedNote = [userNote, pettyNote].filter(Boolean).join(' — ').slice(0, 300);

        // Keep finance_shifts accounting consistent: expected_cash = shift.cash_total;
        // difference compares handed_amount + petty_cash_total against gross cash (i.e. handed vs net_drawer_cash).
        const effectiveHandedWithVouchers = Math.round((handed + zReport.petty_cash_total) * 100) / 100;
        const drawerDiff = Math.round((handed - zReport.net_drawer_cash) * 100) / 100;

        await tx.run(
          `UPDATE finance_shifts
           SET closed_at = CURRENT_TIMESTAMP,
               closed_by = ?,
               expected_cash = ?,
               handed_amount = ?,
               difference = ?,
               close_note = ?
           WHERE id = ? AND closed_at IS NULL`,
          [req.user.id, shift.cash_total, handed, drawerDiff, combinedNote, shift.id]
        );

        await db.createAuditLog({
          study_id: null,
          action_type: 'edit',
          old_values: JSON.stringify({ shift_id: shift.id, gross_cash: shift.cash_total, petty_cash_total: zReport.petty_cash_total }),
          new_values: JSON.stringify({
            shift_id: shift.id,
            net_drawer_cash: zReport.net_drawer_cash,
            handed_cash: handed,
            effective_with_vouchers: effectiveHandedWithVouchers,
            difference: drawerDiff,
            note: combinedNote
          }),
          reason: 'shift_z_report_handover_close',
          changed_by: req.user.id,
          approved_by: req.user.role === 'admin' ? req.user.id : null
        }, tx);

        return buildShiftZReport(tx, shift.id, req.user);
      });

      broadcastEvent('finance:updated', { kind: 'shift', shift_id: out.shift.id });
      res.json({ ...out, message: 'تم تقفيل الوردية وإصدار إيصال تسليم العهدة بنجاح.' });
    } catch (err) {
      financeFail(res, err, 'تعذر تقفيل الوردية.');
    }
  });

  app.delete('/api/daily-expenses/:id', requireAuth, requireManagerPin, async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المصروف غير صالح.' });

      await db.withTransaction(async (tx) => {
        const existing = await tx.get('SELECT * FROM daily_expenses WHERE id = ?', [id]);
        if (!existing) throw financeError(404, 'المصروف غير موجود.');
        await tx.run('DELETE FROM daily_expenses WHERE id = ?', [id]);
        await db.createAuditLog({
        study_id: null, action_type: 'delete',
        old_values: JSON.stringify({ expense_id: existing.id, amount: existing.amount, category: existing.category, expense_date: existing.expense_date }),
        new_values: '{}',
        reason: cleanText(req.body.reason, 500) || 'حذف مصروف يومي',
        changed_by: req.user.id,
        approved_by: req.user.role === 'admin' ? null : req.user.id
        }, tx);
      });
      broadcastEvent('expense:deleted', { expense_id: id });
      res.json({ message: 'تم حذف المصروف بنجاح.' });
    } catch (err) {
      console.error('DELETE /api/daily-expenses/:id error:', err);
      financeFail(res, err, 'تعذر حذف المصروف.');
    }
  });

  // A consistent period snapshot: invoice balances are shown separately from
  // dated cash movements. Legacy migrated balances have approximate dates.
  app.get('/api/admin/finance-period', requireRoles('admin'), async (req, res) => {
    try {
      const { from, to } = financePeriod(req.query);
      if (!from || !to || (Date.parse(to) - Date.parse(from)) / 86400000 > 365) {
        throw financeError(400, 'اختر فترة صحيحة بحد أقصى 366 يوماً.');
      }
      const data = await db.withTransaction(async tx => {
        const bounds = [from, to];
        const studyWhere = "date(created_at,'localtime') BETWEEN ? AND ? AND status NOT IN ('cancelled','rescheduled')";
        const summary = await tx.get(`SELECT COUNT(*) AS studies_count, COALESCE(SUM(price),0) AS total_revenue,
          COALESCE(SUM(remaining_amount),0) AS remaining_amount FROM studies WHERE ${studyWhere}`, bounds);
        const modality = await tx.all(`SELECT modality, COUNT(*) AS count, COALESCE(SUM(price),0) AS revenue
          FROM studies WHERE ${studyWhere} GROUP BY modality`, bounds);
        const payment = await tx.get(`SELECT ROUND(COALESCE(SUM(amount),0),2) AS total_collection,
          ROUND(COALESCE(SUM(CASE WHEN payment_method='Cash' THEN amount ELSE 0 END),0),2) AS cash_collection,
          ROUND(COALESCE(SUM(CASE WHEN kind IN ('refund','legacy_refund') THEN -amount ELSE 0 END),0),2) AS refunds
          FROM (
            SELECT amount, payment_method, kind, created_at FROM study_payments
            UNION ALL
            SELECT amount, payment_method, entry_kind AS kind, created_at FROM payments_ledger WHERE study_payment_id IS NULL
          ) WHERE date(created_at,'localtime') BETWEEN ? AND ?`, bounds);
        const methods = await tx.all(`SELECT payment_method, COUNT(DISTINCT ref_key) AS count, COALESCE(SUM(amount), 0) AS collected
          FROM (
            SELECT payment_method, 's:' || study_id AS ref_key, amount, created_at FROM study_payments
            UNION ALL
            SELECT payment_method, 'p:' || COALESCE(package_id, id) AS ref_key, amount, created_at FROM payments_ledger WHERE study_payment_id IS NULL
          ) WHERE date(created_at,'localtime') BETWEEN ? AND ? GROUP BY payment_method`, bounds);
        const general = await tx.get(`SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*) AS count
          FROM expenses WHERE date(created_at,'localtime') BETWEEN ? AND ?`, bounds);
        const daily = await tx.get(`SELECT COALESCE(SUM(amount),0) AS amount, COUNT(*) AS count
          FROM daily_expenses WHERE expense_date BETWEEN ? AND ?`, bounds);
        const rows = await tx.all(`SELECT * FROM (
          SELECT 'payment' AS source, sp.id, sp.created_at AS date, sp.amount, sp.payment_method AS category,
            sp.kind, s.study_name, s.accession_number, p.full_name, u.full_name AS actor_name,
            NULL AS title, NULL AS doctor_payout_id
          FROM study_payments sp JOIN studies s ON s.id=sp.study_id JOIN patients p ON p.id=s.patient_id
            LEFT JOIN users u ON u.id=sp.collected_by
          WHERE date(sp.created_at,'localtime') BETWEEN ? AND ?
          UNION ALL
          SELECT 'payment' AS source, pl.id, pl.created_at AS date, pl.amount, pl.payment_method AS category,
            pl.entry_kind AS kind, pp.package_name AS study_name, pp.package_code AS accession_number,
            p.full_name, COALESCE(u.full_name, pl.collected_by_name) AS actor_name,
            NULL AS title, NULL AS doctor_payout_id
          FROM payments_ledger pl JOIN physio_packages pp ON pp.id=pl.package_id JOIN patients p ON p.id=pp.patient_id
            LEFT JOIN users u ON u.id=pl.collected_by
          WHERE pl.study_payment_id IS NULL AND date(pl.created_at,'localtime') BETWEEN ? AND ?
          UNION ALL
          SELECT 'expense', e.id, e.created_at, e.amount, e.category, NULL, NULL, NULL, NULL, NULL, e.title, dp.id
          FROM expenses e LEFT JOIN doctor_payouts dp ON dp.expense_id=e.id
          WHERE date(e.created_at,'localtime') BETWEEN ? AND ?
          UNION ALL
          SELECT 'daily_expense', de.id, de.expense_date || ' 12:00:00', de.amount, de.category, NULL,
            NULL, NULL, NULL, de.recorded_by, de.description, NULL
          FROM daily_expenses de WHERE de.expense_date BETWEEN ? AND ?
        ) ORDER BY date DESC, source, id DESC LIMIT 10001`, [...bounds, ...bounds, ...bounds, ...bounds]);
        const expenses = Math.round((Number(general.amount) + Number(daily.amount)) * 100) / 100;
        return {
          totals: { ...summary, ...payment, total_expenses: expenses, expenses_count: general.count + daily.count,
            net_profit: Math.round((Number(payment.total_collection) - expenses) * 100) / 100,
            net_cash: Math.round((Number(payment.cash_collection) - expenses) * 100) / 100 },
          by_modality: Object.fromEntries(modality.map(row => [row.modality, row])),
          by_payment_method: Object.fromEntries(methods.map(row => [row.payment_method, row])),
          ledger: rows.slice(0, 10000), complete: rows.length <= 10000
        };
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(data);
    } catch (error) { financeFail(res, error, 'تعذر تحميل حركات الفترة.'); }
  });

  // ─── Statistics Endpoint ────────────────────────────────────────────────────

  app.get('/api/stats', requireRoles('reception', 'admin'), async (req, res) => {
    try {
      const requestedPeriod = ['today', 'month', 'all'].includes(req.query.period) ? req.query.period : 'today';
      const period = req.user.role === 'admin' ? requestedPeriod : 'today';

      const stats = await db.withTransaction(async tx => {
        let studyWhere = "WHERE status NOT IN ('cancelled', 'rescheduled')";
        let expenseWhere = '';
        const studyExclude = `AND status NOT IN ('cancelled', 'rescheduled')`;
        if (period === 'today') {
          studyWhere = `WHERE date(created_at, 'localtime') = date('now', 'localtime') ${studyExclude}`;
          expenseWhere = `WHERE date(created_at, 'localtime') = date('now', 'localtime')`;
        } else if (period === 'month') {
          studyWhere = `WHERE strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime') ${studyExclude}`;
          expenseWhere = `WHERE strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')`;
        }

        const summary = await tx.get(
          `SELECT COUNT(*) AS studies_count,
                  COALESCE(SUM(price), 0) AS total_revenue,
                  COALESCE(SUM(paid_amount), 0) AS collected_amount,
                  COALESCE(SUM(remaining_amount), 0) AS remaining_amount,
                  COALESCE(SUM(CASE WHEN status = 'waiting' THEN 1 ELSE 0 END), 0) AS waiting_count,
                  COALESCE(SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END), 0) AS in_progress_count,
                  COALESCE(SUM(CASE WHEN status = 'in_review' THEN 1 ELSE 0 END), 0) AS in_review_count,
                  COALESCE(SUM(CASE WHEN status = 'ready_for_review' THEN 1 ELSE 0 END), 0) AS ready_for_review_count,
                  COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_count
           FROM studies ${studyWhere}`
        );

        const todaySummary = await tx.get(
          `SELECT COUNT(*) AS today_studies_count,
                  COALESCE(SUM(price), 0) AS today_revenue,
                  COALESCE(SUM(paid_amount), 0) AS today_collected,
                  COALESCE(SUM(remaining_amount), 0) AS today_remaining
           FROM studies
           WHERE date(created_at, 'localtime') = date('now', 'localtime')
             AND status NOT IN ('cancelled', 'rescheduled')`
        );

        const expRow = await tx.get(
          `SELECT COALESCE(SUM(amount), 0) AS total_expenses, COUNT(*) AS expenses_count FROM expenses ${expenseWhere}`
        );

        // Cash flow is derived from immutable movements on their actual transaction dates.
        const dateCondition = (column) => period === 'today'
          ? ` AND date(${column}, 'localtime') = date('now', 'localtime')`
          : period === 'month' ? ` AND strftime('%Y-%m', ${column}, 'localtime') = strftime('%Y-%m', 'now', 'localtime')` : '';
        const unifiedMovementsSql = `(
          SELECT amount, payment_method, kind, 's:' || study_id AS ref_key, created_at FROM study_payments
          UNION ALL
          SELECT amount, payment_method, entry_kind AS kind, 'p:' || COALESCE(package_id, id) AS ref_key, created_at FROM payments_ledger WHERE study_payment_id IS NULL
        )`;
        const refundRow = await tx.get(
          `SELECT COALESCE(SUM(-amount), 0) AS refunds FROM ${unifiedMovementsSql}
           WHERE kind IN ('refund', 'legacy_refund') ${dateCondition('created_at')}`
        );
        const collectionRow = await tx.get(
          `SELECT COALESCE(SUM(amount), 0) AS collected,
                  COALESCE(SUM(CASE WHEN payment_method = 'Cash' THEN amount ELSE 0 END), 0) AS cash_collected
           FROM ${unifiedMovementsSql} WHERE 1=1 ${dateCondition('created_at')}`
        );

        // Daily expenses recorded by the secretary in daily_expenses for today.
        const todayDate = getTodayDateString();
        const dailyExpRow = await tx.get(
          `SELECT COALESCE(SUM(amount), 0) AS daily_expenses_total, COUNT(*) AS daily_expenses_count
           FROM daily_expenses WHERE expense_date = ?`,
          [todayDate]
        );

        const modalityRows = await tx.all(
          `SELECT modality,
                  COUNT(*) AS count,
                  COALESCE(SUM(price), 0) AS revenue,
                  COALESCE(SUM(paid_amount), 0) AS collected
           FROM studies ${studyWhere}
           GROUP BY modality`
        );

        const paymentRows = await tx.all(
          `SELECT payment_method, COUNT(DISTINCT ref_key) AS count,
                  COALESCE(SUM(amount), 0) AS collected
           FROM ${unifiedMovementsSql} WHERE 1=1 ${dateCondition('created_at')}
           GROUP BY payment_method`
        );

        const debtsSummaryRow = await tx.get(
          `SELECT
            COALESCE(ROUND(SUM(CASE WHEN debtor_type = 'patient' THEN remaining_amount ELSE 0 END), 2), 0) AS patient_debts_total,
            COALESCE(ROUND(SUM(CASE WHEN debtor_type = 'entity' THEN remaining_amount ELSE 0 END), 2), 0) AS entity_claims_total,
            COALESCE(SUM(CASE WHEN ROUND(remaining_amount, 2) > 0 THEN 1 ELSE 0 END), 0) AS open_debts_count
           FROM (
             SELECT debtor_type, remaining_amount FROM studies WHERE status NOT IN ('cancelled', 'rescheduled') AND ROUND(remaining_amount, 2) > 0
             UNION ALL
             SELECT debtor_type, remaining_amount FROM physio_packages WHERE status != 'cancelled' AND ROUND(remaining_amount, 2) > 0
           )`
        );

        const totalPatientsRow = await tx.get(`SELECT COUNT(*) AS total_patients FROM patients`);

        const byModality = {};
        for (const m of ALLOWED_MODALITIES) {
          const found = modalityRows.find((r) => r.modality === m);
          byModality[m] = {
            count: found ? found.count : 0,
            revenue: found ? found.revenue : 0,
            collected: found ? found.collected : 0
          };
        }

        const byPaymentMethod = {};
        for (const pm of ALLOWED_PAYMENT_METHODS) {
          const found = paymentRows.find((r) => r.payment_method === pm);
          byPaymentMethod[pm] = {
            count: found ? found.count : 0,
            collected: found ? found.collected : 0
          };
        }

        const totalRevenue = Number(summary.total_revenue) || 0;
        const collectedAmount = Number(summary.collected_amount) || 0;
        const remainingAmount = Number(summary.remaining_amount) || 0;
        const totalExpenses = Number(expRow.total_expenses) || 0;
        const refunds = Number(refundRow.refunds) || 0;
        const dailyExpensesTotal = Number(dailyExpRow.daily_expenses_total) || 0;
        const periodDaily = await tx.get(`SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count FROM daily_expenses WHERE 1=1 ${dateCondition('expense_date')}`);
        const allExpenses = totalExpenses + Number(periodDaily.total || 0);
        const totalCollection = Math.round(Number(collectionRow.collected || 0) * 100) / 100;
        const cashCollection = Math.round(Number(collectionRow.cash_collected || 0) * 100) / 100;
        const netProfit = Math.round((totalCollection - allExpenses) * 100) / 100;
        const netCash = Math.round((cashCollection - allExpenses) * 100) / 100;

        return {
          period,
          date: getTodayDateString(),
          month: getMonthPrefixString(),
          today_studies_count: todaySummary.today_studies_count || 0,
          studies_count: summary.studies_count || 0,
          total_patients: totalPatientsRow ? totalPatientsRow.total_patients : 0,
          total_revenue: totalRevenue,
          collected_amount: collectedAmount,
          remaining_amount: remainingAmount,
          total_expenses: allExpenses,
          expenses_count: (expRow.expenses_count || 0) + (periodDaily.count || 0),
          refunds: refunds,
          cash_collection: cashCollection,
          total_collection: totalCollection,
          daily_expenses_total: dailyExpensesTotal,
          daily_expenses_count: dailyExpRow.daily_expenses_count || 0,
          net_cash: netCash,
          net_profit: netProfit,
          patient_debts_total: Number(debtsSummaryRow?.patient_debts_total || 0),
          entity_claims_total: Number(debtsSummaryRow?.entity_claims_total || 0),
          open_debts_count: Number(debtsSummaryRow?.open_debts_count || 0),
          by_status: {
            waiting: summary.waiting_count || 0,
            in_progress: summary.in_progress_count || 0,
            in_review: summary.in_review_count || 0,
            ready_for_review: summary.ready_for_review_count || 0,
            completed: summary.completed_count || 0
          },
          by_modality: byModality,
          by_payment_method: byPaymentMethod
        };
      });
      res.json(stats);
    } catch (err) {
      console.error('GET /api/stats error:', err);
      res.status(500).json({ error: 'تعذر حساب الإحصائيات المالية.' });
    }
  });

  // ─── Smart Operational & Financial Anomaly Radar (Admin Only) ─────────────
  app.get('/api/admin/smart-alerts', requireRoles('admin'), async (req, res) => {
    try {
      const requestedPeriod = req.query.period || (req.query.from && req.query.to ? 'custom' : 'today');
      const { from, to } = financePeriod({ ...req.query, period: requestedPeriod });
      const hasRange = Boolean(from && to);
      const studyDateFilter = hasRange ? "AND date(s.created_at, 'localtime') BETWEEN ? AND ?" : '';
      const shiftDateFilter = hasRange ? "AND date(sh.closed_at, 'localtime') BETWEEN ? AND ?" : '';
      const rangeParams = hasRange ? [from, to] : [];

      const payload = await db.withTransaction(async (tx) => {
        // 1. Completed studies with unpaid remaining balance
        const completedUnpaid = await tx.all(
          `SELECT s.id, s.accession_number, s.study_name, s.modality, s.price, s.paid_amount,
                  ROUND(COALESCE(s.remaining_amount, 0), 2) AS remaining_amount,
                  s.created_at, p.id AS patient_id, p.patient_code, p.full_name, p.phone
           FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           WHERE s.status = 'completed'
             AND ROUND(COALESCE(s.remaining_amount, 0), 2) > 0
             ${studyDateFilter}
           ORDER BY s.remaining_amount DESC, s.id DESC
           LIMIT 30`,
          rangeParams
        );

        // 2. High discounts (> 30% of original_price) without a contracted entity
        const highDiscounts = await tx.all(
          `SELECT s.id, s.accession_number, s.study_name, s.modality,
                  s.original_price, s.discount_amount, s.price,
                  ROUND((COALESCE(s.discount_amount, 0) * 100.0) / s.original_price, 1) AS discount_percent,
                  s.created_at, p.id AS patient_id, p.patient_code, p.full_name
           FROM studies s
           INNER JOIN patients p ON p.id = s.patient_id
           WHERE s.status NOT IN ('cancelled', 'rescheduled')
             AND s.contracted_entity_id IS NULL
             AND COALESCE(s.original_price, 0) > 0
             AND (COALESCE(s.discount_amount, 0) * 1.0 / s.original_price) > 0.30
             ${studyDateFilter}
           ORDER BY discount_percent DESC, s.id DESC
           LIMIT 30`,
          rangeParams
        );

        // 3. Physio packages nearing expiration (remaining_sessions <= 1) with unpaid balance
        const expiringPhysioDebt = await tx.all(
          `SELECT pp.id, pp.package_code, pp.package_name, pp.total_sessions, pp.used_sessions,
                  pp.remaining_sessions, pp.total_amount, pp.paid_amount,
                  ROUND(COALESCE(pp.remaining_amount, 0), 2) AS remaining_amount,
                  p.id AS patient_id, p.patient_code, p.full_name, p.phone
           FROM physio_packages pp
           INNER JOIN patients p ON p.id = pp.patient_id
           WHERE pp.status != 'cancelled'
             AND COALESCE(pp.remaining_sessions, 0) <= 1
             AND ROUND(COALESCE(pp.remaining_amount, 0), 2) > 0
           ORDER BY pp.remaining_amount DESC, pp.id DESC
           LIMIT 30`
        );

        // 4. Closed shifts with cash deficit (difference < 0)
        const deficitShifts = await tx.all(
          `SELECT sh.id, sh.employee_id, u.full_name AS employee_name, sh.opened_at, sh.closed_at,
                  COALESCE(sh.expected_cash, 0) AS expected_cash,
                  COALESCE(sh.handed_amount, 0) AS handed_amount,
                  ROUND(COALESCE(sh.difference, 0), 2) AS difference,
                  sh.close_note
           FROM finance_shifts sh
           LEFT JOIN users u ON u.id = sh.employee_id
           WHERE sh.closed_at IS NOT NULL
             AND ROUND(COALESCE(sh.difference, 0), 2) < 0
             ${shiftDateFilter}
           ORDER BY sh.closed_at DESC, sh.id DESC
           LIMIT 20`,
          rangeParams
        );

        const alerts = [];
        for (const item of completedUnpaid) {
          alerts.push({
            type: 'completed_unpaid',
            severity: 'high',
            title: `فحص مكتمل بمتبقي غير محصّل (${item.remaining_amount} ج.م)`,
            detail: `${item.full_name} (${item.patient_code}) — ${item.study_name}`,
            study_id: item.id,
            patient_code: item.patient_code,
            amount: item.remaining_amount
          });
        }
        for (const item of highDiscounts) {
          alerts.push({
            type: 'high_discount_no_entity',
            severity: 'medium',
            title: `خصم مرتفع (${item.discount_percent}%) بدون جهة متعاقدة`,
            detail: `${item.full_name} (${item.patient_code}) — ${item.study_name} (خصم ${item.discount_amount} من ${item.original_price})`,
            study_id: item.id,
            patient_code: item.patient_code,
            amount: item.discount_amount
          });
        }
        for (const item of expiringPhysioDebt) {
          alerts.push({
            type: 'expiring_physio_with_debt',
            severity: 'high',
            title: `باقة علاج طبيعي قاربت الانتهاء بمديونية (${item.remaining_amount} ج.م)`,
            detail: `${item.full_name} (${item.patient_code}) — ${item.package_name} (متبقي ${item.remaining_sessions} جلسة)`,
            package_id: item.id,
            patient_code: item.patient_code,
            amount: item.remaining_amount
          });
        }
        for (const item of deficitShifts) {
          alerts.push({
            type: 'deficit_shift',
            severity: 'critical',
            title: `عجز مالي في وردية مغلقة (${item.difference} ج.م)`,
            detail: `${item.employee_name || 'موظف'} — وردية #${item.id}`,
            shift_id: item.id,
            amount: item.difference
          });
        }

        const completedUnpaidTotal = Math.round(completedUnpaid.reduce((s, r) => s + (Number(r.remaining_amount) || 0), 0) * 100) / 100;
        const deficitShiftsTotal = Math.round(deficitShifts.reduce((s, r) => s + (Number(r.difference) || 0), 0) * 100) / 100;

        return {
          period: { from: from || null, to: to || null, requested: requestedPeriod },
          total_alerts: alerts.length,
          summary: {
            completed_unpaid_count: completedUnpaid.length,
            completed_unpaid_total: completedUnpaidTotal,
            high_discount_count: highDiscounts.length,
            expiring_physio_debt_count: expiringPhysioDebt.length,
            deficit_shifts_count: deficitShifts.length,
            deficit_shifts_total: deficitShiftsTotal
          },
          alerts,
          completed_unpaid: completedUnpaid,
          high_discount_no_entity: highDiscounts,
          expiring_physio_with_debt: expiringPhysioDebt,
          deficit_shifts: deficitShifts
        };
      });

      res.json(payload);
    } catch (err) {
      financeFail(res, err, 'تعذر تحميل تنبيهات الرادار الذكي للإدارة.');
    }
  });
};
