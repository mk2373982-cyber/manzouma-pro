'use strict';

const crypto = require('node:crypto');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function computeNetFinancials({ originalPrice = 0, discountAmount = 0, paidAmount = 0 } = {}) {
  const orig = Math.max(0, round2(originalPrice));
  const disc = Math.max(0, Math.min(orig, round2(discountAmount)));
  const price = Math.max(0, round2(orig - disc));
  const paid = Math.max(0, Math.min(price, round2(paidAmount)));
  const remaining = Math.max(0, round2(price - paid));
  return {
    original_price: orig,
    discount_amount: disc,
    price,
    paid_amount: paid,
    remaining_amount: remaining
  };
}

function resolveEffectiveStudyPrice(row) {
  const direct = Number(row && row.price) || 0;
  if (direct > 0) return round2(direct);
  const totalSessions = Number(row && row.pkg_total_sessions) || 0;
  const totalPkg = Number(row && row.pkg_total_amount) || 0;
  if (row && row.package_id && totalSessions > 0 && totalPkg > 0) {
    return round2(totalPkg / totalSessions);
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

function caseCommission(doctor, rowOrPrice) {
  if (rowOrPrice && typeof rowOrPrice === 'object') {
    return computePerformingCaseCommission(doctor, rowOrPrice).cents;
  }
  return doctor.commission_type === 'fixed'
    ? Math.round(doctor.commission_value * 100)
    : Math.round(Math.round(Number(rowOrPrice || 0) * 100) * doctor.commission_value / 100);
}

function generateStandaloneReceiptCode(prefix = 'RCP-P') {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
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

function createBillingService({
  formatLocalYmd,
  getTodayDateString,
  financeError,
  ALLOWED_PAYMENT_METHODS = ['Cash', 'InstaPay', 'Card', 'Wallet', 'Vodafone Cash', 'Insurance']
}) {
  function financePeriod(input = {}) {
    let from = input.from || null;
    let to = input.to || null;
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
    const valid = (value) => typeof value === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && Number.isFinite(Date.parse(value))
      && new Date(value).toISOString().slice(0, 10) === value;
    if ((from || to) && (!valid(from) || !valid(to) || from > to)) {
      throw financeError(400, 'الفترة الزمنية غير صالحة؛ أرسل from وto بصيغة YYYY-MM-DD.');
    }
    return { from, to };
  }

  async function unpaidDoctorCases(connection, doctorId, period) {
    return connection.all(
      `SELECT s.id, s.accession_number, s.modality, s.study_name, s.price, s.created_at,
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
      ORDER BY s.id`,
      period.from ? [doctorId, period.from, period.to] : [doctorId]
    );
  }

  async function doctorFinanceSummary(connection, period) {
    const doctors = await connection.all(
      "SELECT id,username,full_name,is_active,commission_type,commission_value FROM users WHERE role='doctor' ORDER BY id"
    );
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
      const paid = await connection.get(
        'SELECT COALESCE(SUM(amount),0) AS total FROM doctor_payouts WHERE doctor_id=?',
        [doctor.id]
      );
      Object.assign(doctor, {
        approved_cases: approvedRows.length,
        approved_revenue: round2(approvedRevenue),
        unpaid_cases: rows.length,
        due_amount: rows.reduce((total, row) => total + caseCommission(doctor, row), 0) / 100,
        paid_total: paid.total
      });
    }
    return doctors;
  }

  async function shiftSummary(connection, id) {
    return connection.get(
      `SELECT s.*,u.full_name AS employee_name,u.username,closer.full_name AS closed_by_name,
        COUNT(p.id) AS payments_count, COALESCE(ROUND(SUM(p.amount),2),0) AS collected_total,
        COALESCE(ROUND(SUM(CASE WHEN p.payment_method='Cash' THEN p.amount ELSE 0 END),2),0) AS cash_total,
        COALESCE(ROUND(SUM(CASE WHEN p.payment_method!='Cash' THEN p.amount ELSE 0 END),2),0) AS electronic_total
      FROM finance_shifts s JOIN users u ON u.id=s.employee_id LEFT JOIN users closer ON closer.id=s.closed_by
      LEFT JOIN (
        SELECT id, shift_id, amount, payment_method FROM study_payments
        UNION ALL
        SELECT id, shift_id, amount, payment_method FROM payments_ledger WHERE study_payment_id IS NULL
      ) p ON p.shift_id=s.id WHERE s.id=? GROUP BY s.id`,
      [id]
    );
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
      byPaymentMethod[pm].amount = round2(byPaymentMethod[pm].amount + amt);
      grossTotal = round2(grossTotal + amt);
      if (pm === 'Cash') {
        if (amt < 0 || m.kind === 'refund') {
          cashRefunds = round2(cashRefunds + amt);
        } else if (m.kind === 'installment' || m.kind === 'entity_settlement') {
          cashDebtInstallments = round2(cashDebtInstallments + amt);
        } else {
          cashInitial = round2(cashInitial + amt);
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

    const pettyCashTotal = round2(pettyCashItems.reduce((s, r) => s + (Number(r.amount) || 0), 0));
    const grossCash = byPaymentMethod.Cash ? byPaymentMethod.Cash.amount : 0;
    const electronicTotal = round2(grossTotal - grossCash);
    const netDrawerCash = round2(grossCash - pettyCashTotal);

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

  return {
    round2,
    computeNetFinancials,
    financePeriod,
    resolveEffectiveStudyPrice,
    computePerformingCaseCommission,
    computeReferringCaseCommission,
    caseCommission,
    unpaidDoctorCases,
    doctorFinanceSummary,
    shiftSummary,
    generateStandaloneReceiptCode,
    ensureOpenShiftForUser,
    enrichPhysioPackage,
    buildShiftZReport
  };
}

module.exports = {
  round2,
  computeNetFinancials,
  resolveEffectiveStudyPrice,
  computePerformingCaseCommission,
  computeReferringCaseCommission,
  caseCommission,
  generateStandaloneReceiptCode,
  enrichPhysioPackage,
  createBillingService
};
