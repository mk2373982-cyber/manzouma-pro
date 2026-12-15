'use strict';

const RADIOLOGY_MODALITIES = new Set(['X-Ray', 'CT', 'MRI', 'US']);

function stripHtmlBasic(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeGender(raw) {
  const g = String(raw || '').trim().toLowerCase();
  if (g === 'ذكر' || g === 'male' || g === 'm') return 'male';
  if (g === 'أنثى' || g === 'انثى' || g === 'female' || g === 'f') return 'female';
  return 'unknown';
}

function resolveEffectiveSpecialty(facilityMode, modality) {
  const mode = String(facilityMode || 'radiology').trim().toLowerCase();
  const mod = String(modality || '').trim();
  if (mode === 'polyclinic') {
    if (mod === 'LAB') return 'lab';
    if (mod === 'CLINIC') return 'clinic';
    if (mod === 'PHYSIO') return 'physio';
    if (RADIOLOGY_MODALITIES.has(mod)) return 'radiology';
    return 'radiology';
  }
  if (mod === 'LAB') return 'lab';
  if (mod === 'CLINIC') return 'clinic';
  if (mod === 'PHYSIO') return 'physio';
  return mode;
}

function parseRangeBounds(rangeStr) {
  const m = String(rangeStr || '').match(/(-?\d+(?:\.\d+)?)\s*(?:-|–|—|to|إلى)\s*(-?\d+(?:\.\d+)?)/i);
  if (!m) return null;
  const low = Number(m[1]);
  const high = Number(m[2]);
  if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) return null;
  return { low, high };
}

function evaluateClinicalGuard({ study = {}, reportHtml = '', clinicalData = null, facilityMode = 'radiology', physioPackage = null } = {}) {
  const warnings = [];
  const specialty = resolveEffectiveSpecialty(facilityMode, study.modality);
  const plainText = stripHtmlBasic(reportHtml);
  const cdata = clinicalData && typeof clinicalData === 'object' ? clinicalData : {};

  if (specialty === 'radiology') {
    // 1. Check Conclusion / Impression / الخلاصة section
    const hasConclusion = /\b(conclusion|impression|opinion|summary)\b|الخلاصة|الخلاصه|الاستنتاج|الرأي/i.test(plainText);
    if (!hasConclusion) {
      warnings.push({
        code: 'CLINICAL_MISSING_CONCLUSION',
        severity: 'warning',
        message: 'الحارس السريري (أشعة): التقرير لا يحتوي على قسم "الخلاصة / Conclusion / Impression". يرجى مراجعته أو تأكيد الاعتماد يدوياً.'
      });
    }

    // 2. Check Gender-Anatomy consistency (avoiding false positives on "cervical spine")
    const gender = normalizeGender(study.gender);
    const cleanedForAnatomy = plainText.replace(/\bcervical\s+spine\b/gi, '');
    if (gender === 'male') {
      const femaleMatch = cleanedForAnatomy.match(/\b(uterus|uterine|ovary|ovaries|ovarian|endometrium|endometrial|pregnancy|pregnant|gestational|fallopian)\b|الرحم|المبيض|المبيضين|بطانة الرحم|حمل/i);
      if (femaleMatch) {
        warnings.push({
          code: 'CLINICAL_GENDER_MISMATCH',
          severity: 'critical',
          message: `الحارس السريري (أشعة): تعارض محتمل مع جنس المريض (ذكر) — تم رصد مصطلح "${femaleMatch[0]}" داخل نص التقرير.`
        });
      }
    } else if (gender === 'female') {
      const maleMatch = cleanedForAnatomy.match(/\b(prostate|prostatic|testis|testes|testicular|scrotum|scrotal|epididymis|seminal\s+vesicle)\b|البروستاتا|الخصية|الخصيتين|الصفن/i);
      if (maleMatch) {
        warnings.push({
          code: 'CLINICAL_GENDER_MISMATCH',
          severity: 'critical',
          message: `الحارس السريري (أشعة): تعارض محتمل مع جنس المريضة (أنثى) — تم رصد مصطلح "${maleMatch[0]}" داخل نص التقرير.`
        });
      }
    }
  } else if (specialty === 'lab') {
    const rows = Array.isArray(cdata.lab_rows) ? cdata.lab_rows : [];
    const emptyRows = rows.filter((r) => r && (String(r.test_name || '').trim() || String(r.parameter || '').trim()) && String(r.result ?? '').trim() === '');
    if (emptyRows.length > 0) {
      warnings.push({
        code: 'CLINICAL_LAB_EMPTY_ROW',
        severity: 'warning',
        message: `الحارس السريري (معمل): يوجد ${emptyRows.length} صف تحليل بدون نتيجة مسجلة. يرجى استكمال القيم أو تأكيد الاعتماد يدوياً.`
      });
    }

    const criticalRows = [];
    for (const r of rows) {
      if (!r) continue;
      const flag = String(r.flag || '').trim().toLowerCase();
      if (flag === 'critical' || flag === 'critical_high' || flag === 'critical_low' || flag === 'panic') {
        criticalRows.push(r.test_name || r.parameter || 'تحليل');
        continue;
      }
      const val = Number(r.result);
      const bounds = parseRangeBounds(r.normal_range || r.reference_range);
      if (Number.isFinite(val) && bounds && bounds.high > 0) {
        if (val >= bounds.high * 1.5 || (bounds.low > 0 && val <= bounds.low * 0.5)) {
          criticalRows.push(`${r.test_name || r.parameter || 'تحليل'} (${val})`);
        }
      }
    }
    if (criticalRows.length > 0) {
      warnings.push({
        code: 'CLINICAL_LAB_CRITICAL_VALUE',
        severity: 'critical',
        message: `الحارس السريري (معمل): تم رصد قيم حرجة خارج النطاق الطبيعي (${criticalRows.slice(0, 3).join('، ')}). يرجى المراجعة قبل الاعتماد.`
      });
    }
  } else if (specialty === 'clinic') {
    const hasDiagnosis = Boolean(String(cdata.diagnosis || '').trim()) || /التشخيص|diagnosis|assessment/i.test(plainText);
    const prescriptions = Array.isArray(cdata.prescriptions) ? cdata.prescriptions : [];
    const hasRx = prescriptions.some((p) => p && String(p.drug || p.name || '').trim())
      || Boolean(String(cdata.treatment_plan || cdata.prescription_text || '').trim())
      || /الروشتة|العلاج|prescription|rx\b|plan\b/i.test(plainText);
    if (!hasDiagnosis && !hasRx) {
      warnings.push({
        code: 'CLINICAL_CLINIC_MISSING_DIAGNOSIS',
        severity: 'warning',
        message: 'الحارس السريري (عيادة): يرجى إدخال التشخيص السريري أو خطة العلاج/الروشتة قبل إغلاق الزيارة.'
      });
    }
  } else if (specialty === 'physio') {
    if (physioPackage && Number(physioPackage.remaining_sessions) <= 1) {
      const rem = Number(physioPackage.remaining_sessions) || 0;
      warnings.push({
        code: 'CLINICAL_PHYSIO_RENEWAL_DUE',
        severity: 'info',
        message: rem === 0
          ? 'الحارس السريري (علاج طبيعي): هذه هي الجلسة الأخيرة في الباقة (المتبقي 0 جلسة) — يُنصح باقتراح تجديد الباقة للمريض.'
          : 'الحارس السريري (علاج طبيعي): متبقي جلسة واحدة فقط في الباقة — يُنصح بتذكير المريض والاستقبال بتجديد الباقة.'
      });
    }
  }

  return {
    ok: warnings.length === 0,
    specialty,
    warnings
  };
}

module.exports = {
  evaluateClinicalGuard,
  resolveEffectiveSpecialty
};
