'use strict';

const {
  transliterateArabicToLatin,
  formatDisplayEnglishName,
  formatDicomPatientName,
  mergeArabicCompoundTokens,
  normalizeArabicToken,
  transliterateArabicWord
} = require('../../lib/worklist-format');

async function getTransliterationSuggestion(name, db) {
  const cleanName = String(name || '').trim();
  if (!cleanName) {
    return { english_name: '', dicom_name: '' };
  }
  const overrides = db && typeof db.getTransliterationOverridesMap === 'function'
    ? await db.getTransliterationOverridesMap()
    : {};
  const englishName = formatDisplayEnglishName(cleanName, overrides);
  const dicomName = formatDicomPatientName(cleanName, { overrides, englishName });
  return {
    english_name: englishName,
    dicom_name: dicomName
  };
}

async function learnPatientNameOverrides(fullName, englishName, db, tx) {
  if (!db || typeof db.learnTransliterationOverrides !== 'function') return;
  const cleanAr = String(fullName || '').trim();
  const cleanEn = String(englishName || '').trim();
  if (!cleanAr || !cleanEn) return;
  await db.learnTransliterationOverrides(cleanAr, cleanEn, tx);
}

module.exports = {
  transliterateArabicToLatin,
  formatDisplayEnglishName,
  formatDicomPatientName,
  mergeArabicCompoundTokens,
  normalizeArabicToken,
  transliterateArabicWord,
  getTransliterationSuggestion,
  learnPatientNameOverrides
};
