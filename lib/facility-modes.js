'use strict';

const ALLOWED_FACILITY_MODES = Object.freeze(['radiology', 'lab', 'clinic', 'physio', 'polyclinic']);
const KNOWN_LICENSE_FEATURES = Object.freeze(['prior_studies_archive']);

const FACILITY_MODE_META = Object.freeze({
  radiology: Object.freeze({
    mode: 'radiology',
    labelAr: 'مركز أشعة تشخيصية',
    labelEn: 'Diagnostic Radiology Center',
    badgeAr: 'مركز أشعة',
    modalities: Object.freeze(['X-Ray', 'CT', 'MRI', 'US']),
    capabilities: Object.freeze({
      radiologyEditor: true,
      pacs: true,
      wordCompanion: true,
      labEditor: false,
      clinicPrescription: false,
      physioRehab: false
    })
  }),
  lab: Object.freeze({
    mode: 'lab',
    labelAr: 'معمل تحاليل طبية',
    labelEn: 'Medical Analysis Laboratory',
    badgeAr: 'معمل تحاليل',
    modalities: Object.freeze(['LAB']),
    capabilities: Object.freeze({
      radiologyEditor: false,
      pacs: false,
      wordCompanion: true,
      labEditor: true,
      clinicPrescription: false,
      physioRehab: false
    })
  }),
  clinic: Object.freeze({
    mode: 'clinic',
    labelAr: 'عيادة طبية متخصصة',
    labelEn: 'Specialized Medical Clinic',
    badgeAr: 'عيادة طبية',
    modalities: Object.freeze(['CLINIC']),
    capabilities: Object.freeze({
      radiologyEditor: false,
      pacs: false,
      wordCompanion: true,
      labEditor: false,
      clinicPrescription: true,
      physioRehab: false
    })
  }),
  physio: Object.freeze({
    mode: 'physio',
    labelAr: 'مركز علاج طبيعي وتأهيل',
    labelEn: 'Physiotherapy & Rehabilitation Center',
    badgeAr: 'علاج طبيعي وتأهيل',
    modalities: Object.freeze(['PHYSIO']),
    capabilities: Object.freeze({
      radiologyEditor: false,
      pacs: false,
      wordCompanion: true,
      labEditor: false,
      clinicPrescription: false,
      physioRehab: true
    })
  }),
  polyclinic: Object.freeze({
    mode: 'polyclinic',
    labelAr: 'مجمع طبي شامل',
    labelEn: 'Comprehensive Medical Polyclinic',
    badgeAr: 'مجمع طبي',
    modalities: Object.freeze(['X-Ray', 'CT', 'MRI', 'US', 'LAB', 'CLINIC', 'PHYSIO']),
    capabilities: Object.freeze({
      radiologyEditor: true,
      pacs: true,
      wordCompanion: true,
      labEditor: true,
      clinicPrescription: true,
      physioRehab: true
    })
  })
});

function getFacilityModeMeta(mode) {
  const key = String(mode || 'radiology').trim().toLowerCase();
  return FACILITY_MODE_META[key] || FACILITY_MODE_META.radiology;
}

function hasLicensedFeature(_features, _featureKey) {
  return true;
}

module.exports = {
  ALLOWED_FACILITY_MODES,
  KNOWN_LICENSE_FEATURES,
  FACILITY_MODE_META,
  getFacilityModeMeta,
  hasLicensedFeature
};
