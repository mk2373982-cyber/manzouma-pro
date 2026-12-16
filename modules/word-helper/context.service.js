'use strict';

const { logNonFatal } = require('../../lib/safe-log');

const WORD_MODE_UI = Object.freeze({
  radiology: Object.freeze({
    title: 'مساعد تقارير الأشعة',
    prior_label: 'فحوصات الأشعة السابقة',
    exam_label: 'الفحص',
    approve_btn: 'اعتماد التقرير النهائي'
  }),
  lab: Object.freeze({
    title: 'مساعد تقارير المعمل',
    prior_label: 'التحاليل السابقة للمريض',
    exam_label: 'التحليل',
    approve_btn: 'اعتماد نتيجة التحليل'
  }),
  clinic: Object.freeze({
    title: 'مساعد العيادة والروشتة',
    prior_label: 'الزيارات والتشخيصات السابقة',
    exam_label: 'الكشف',
    approve_btn: 'اعتماد التقرير / الروشتة'
  }),
  physio: Object.freeze({
    title: 'مساعد العلاج الطبيعي',
    prior_label: 'جلسات وتقييمات سابقة',
    exam_label: 'الجلسة / البرنامج',
    approve_btn: 'اعتماد تقييم الجلسة'
  })
});

const WORD_QUICK_SNIPPETS = Object.freeze({
  radiology: Object.freeze([
    { code: '#imp', title: 'Impression / Conclusion', text: 'IMPRESSION / CONCLUSION:\n- ' },
    { code: '#norm', title: 'No acute abnormality', text: 'No acute intracranial, thoracic, or abdominal abnormality detected.' },
    { code: '#corr', title: 'Clinical correlation', text: 'Clinical and laboratory correlation is recommended.' },
    { code: '#fu', title: 'Follow-up study', text: 'Follow-up study is advised to monitor interval change.' }
  ]),
  lab: Object.freeze([
    { code: '#ver', title: 'Results verified & repeated', text: 'Comment: Results verified and repeated.' },
    { code: '#corr', title: 'Clinical correlation', text: 'Clinical correlation is recommended.' },
    { code: '#hem', title: 'Hemolyzed / Lipemic sample', text: 'Note: Slightly hemolyzed / lipemic sample.' },
    { code: '#crit', title: 'Critical value communicated', text: 'Critical value communicated to physician.' },
    { code: '#ref', title: 'Reference range verified', text: 'Reference range verified according to age & gender.' }
  ]),
  clinic: Object.freeze([
    { code: '#cc', title: 'Chief Complaint & History', text: 'Chief Complaint & History:\n- ' },
    { code: '#oe', title: 'On Examination', text: 'On Examination:\n- General: Good\n- Vitals: Stable\n- Systemic: ' },
    { code: '#dx', title: 'Diagnosis', text: 'Diagnosis:\n- ' },
    { code: '#rx', title: 'Rx / Treatment Plan', text: 'Rx / Treatment Plan:\n1. ' },
    { code: '#inv', title: 'Requested Investigations', text: 'Requested Investigations:\n- ' },
    { code: '#fu', title: 'Follow-up visit', text: 'Follow-up visit after ...' }
  ]),
  physio: Object.freeze([
    { code: '#vas', title: 'Initial Assessment & VAS', text: 'Initial Assessment & Pain Scale (VAS): /10\n- ' },
    { code: '#rom', title: 'ROM & Muscle Strength', text: 'Range of Motion (ROM) & Muscle Strength:\n- ' },
    { code: '#prot', title: 'Session Protocol', text: 'Session Protocol (Manual Therapy / Electrotherapy / Therapeutic Exercises):\n- ' },
    { code: '#hep', title: 'Home Exercise Program (HEP)', text: 'Home Exercise Program (HEP):\n- ' },
    { code: '#prog', title: 'Session Progress & Next Goal', text: 'Session Progress & Next Goal:\n- ' }
  ])
});

function resolveWordEffectiveMode(facilityMode, modality) {
  const mode = String(facilityMode || 'radiology').trim().toLowerCase();
  const mod = String(modality || '').trim().toUpperCase();
  if (mode === 'polyclinic') {
    if (mod === 'LAB') return 'lab';
    if (mod === 'CLINIC') return 'clinic';
    if (mod === 'PHYSIO') return 'physio';
    return 'radiology';
  }
  if (['radiology', 'lab', 'clinic', 'physio'].includes(mode)) return mode;
  return 'radiology';
}

function buildWordConfigPayload({ facilityMode }) {
  const normalizedMode = String(facilityMode || 'radiology').trim().toLowerCase();
  const baseEffective = normalizedMode === 'polyclinic'
    ? 'radiology'
    : resolveWordEffectiveMode(normalizedMode, '');
  return {
    facility_mode: normalizedMode,
    effective_mode: baseEffective,
    pacs_enabled: normalizedMode === 'radiology' || normalizedMode === 'polyclinic',
    mode_ui: WORD_MODE_UI[baseEffective] || WORD_MODE_UI.radiology,
    quick_snippets: WORD_QUICK_SNIPPETS[baseEffective] || WORD_QUICK_SNIPPETS.radiology
  };
}

async function buildWordStudyModeContext({ db, row }) {
  const settings = await db.getCenterSettings();
  const facilityMode = settings.facility_mode || settings.facility_type || 'radiology';
  const effectiveMode = resolveWordEffectiveMode(facilityMode, row && row.modality);
  const pacsEnabled = effectiveMode === 'radiology';
  const modeUi = WORD_MODE_UI[effectiveMode] || WORD_MODE_UI.radiology;
  const quickSnippets = WORD_QUICK_SNIPPETS[effectiveMode] || WORD_QUICK_SNIPPETS.radiology;

  let physioPackageInfo = null;
  if (effectiveMode === 'physio' && row) {
    try {
      const pkgRow = row.package_id
        ? await db.get(
          `SELECT id, package_code, package_name, total_sessions, used_sessions, remaining_sessions, status
           FROM physio_packages WHERE id = ?`,
          [row.package_id]
        )
        : await db.get(
          `SELECT id, package_code, package_name, total_sessions, used_sessions, remaining_sessions, status
           FROM physio_packages WHERE patient_id = ? AND status != 'cancelled'
           ORDER BY CASE WHEN status = 'active' THEN 0 ELSE 1 END, id DESC LIMIT 1`,
          [row.patient_id]
        );
      if (pkgRow) {
        physioPackageInfo = {
          id: pkgRow.id,
          package_code: pkgRow.package_code || '',
          package_name: pkgRow.package_name || '',
          total_sessions: Number(pkgRow.total_sessions) || 0,
          used_sessions: Number(pkgRow.used_sessions) || 0,
          remaining_sessions: Number(pkgRow.remaining_sessions) || 0,
          status: pkgRow.status || 'active'
        };
      }
    } catch (err) {
      logNonFatal('wordHelper.context.physioPackageInfo', err);
    }
  }

  return {
    facility_mode: facilityMode,
    effective_mode: effectiveMode,
    pacs_enabled: pacsEnabled,
    mode_ui: modeUi,
    quick_snippets: quickSnippets,
    physio_package_info: physioPackageInfo
  };
}

module.exports = {
  WORD_MODE_UI,
  WORD_QUICK_SNIPPETS,
  resolveWordEffectiveMode,
  buildWordConfigPayload,
  buildWordStudyModeContext
};
