'use strict';

const { studyInstanceUidFor } = require('../../lib/worklist-format');
const { logNonFatal } = require('../../lib/safe-log');

const DEFAULT_VIEWER_TEMPLATE = '/stone-webviewer/index.html?study={studyUid}';

function trimSlash(urlStr) {
  return String(urlStr || '').trim().replace(/\/+$/, '');
}

function parseJsonSafe(raw, fallback = {}) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function parseBool(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || val === 'true' || val === 'yes') return true;
  if (val === 0 || val === '0' || val === 'false' || val === 'no') return false;
  return fallback;
}

function createOrthancService({ db, env = process.env, fetchImpl = fetch } = {}) {
  async function getSettings(override = {}) {
    const row = db && typeof db.getCenterSettings === 'function'
      ? await db.getCenterSettings().catch(() => ({}))
      : {};
    const saved = parseJsonSafe(row && row.pacs_config_json, {});
    const ov = override && typeof override === 'object' ? override : {};
    const facilityMode = String((row && (row.facility_mode || row.facility_type)) || 'radiology').trim().toLowerCase();

    const orthancEnabled = ov.orthanc_enabled !== undefined
      ? parseBool(ov.orthanc_enabled, false)
      : (saved.orthanc_enabled !== undefined ? parseBool(saved.orthanc_enabled, false) : parseBool(env.ORTHANC_ENABLED, false));

    const orthancBaseUrl = trimSlash(
      ov.orthanc_base_url ?? ov.orthanc_url ?? saved.orthanc_base_url ?? saved.orthanc_url ?? env.ORTHANC_BASE_URL ?? env.ORTHANC_URL ?? ''
    );
    const orthancPublicUrl = trimSlash(
      ov.orthanc_public_url ?? saved.orthanc_public_url ?? env.ORTHANC_PUBLIC_URL ?? orthancBaseUrl
    );
    const orthancUsername = String(
      ov.orthanc_username ?? ov.orthanc_user ?? saved.orthanc_username ?? saved.orthanc_user ?? env.ORTHANC_USERNAME ?? env.ORTHANC_USER ?? ''
    ).trim();
    const orthancPassword = String(
      ov.orthanc_password ?? ov.orthanc_pass ?? saved.orthanc_password ?? saved.orthanc_pass ?? env.ORTHANC_PASSWORD ?? env.ORTHANC_PASS ?? ''
    );
    const viewerUrlTemplate = String(
      ov.orthanc_viewer_url_template ?? saved.orthanc_viewer_url_template ?? env.ORTHANC_VIEWER_URL_TEMPLATE ?? DEFAULT_VIEWER_TEMPLATE
    ).trim() || DEFAULT_VIEWER_TEMPLATE;

    const mwlEnabled = ov.mwl_enabled !== undefined
      ? parseBool(ov.mwl_enabled, false)
      : (saved.mwl_enabled !== undefined ? parseBool(saved.mwl_enabled, false) : parseBool(env.MWL_ENABLED, false));

    const mwlWorklistDir = String(
      ov.mwl_worklist_dir ?? ov.orthanc_mwl_dir ?? saved.mwl_worklist_dir ?? saved.orthanc_mwl_dir ?? env.MWL_WORKLIST_DIR ?? env.ORTHANC_MWL_DIR ?? ''
    ).trim();

    const dicomDefaultAet = String(
      ov.dicom_default_aet ?? saved.dicom_default_aet ?? env.DICOM_DEFAULT_AET ?? 'ORTHANC'
    ).trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'ORTHANC';

    return {
      facility_mode: facilityMode,
      is_radiology_mode: facilityMode === 'radiology',
      orthanc_enabled: orthancEnabled,
      orthanc_base_url: orthancBaseUrl,
      orthanc_public_url: orthancPublicUrl || orthancBaseUrl,
      orthanc_username: orthancUsername,
      orthanc_password: orthancPassword,
      orthanc_viewer_url_template: viewerUrlTemplate,
      mwl_enabled: mwlEnabled,
      mwl_worklist_dir: mwlWorklistDir,
      dicom_default_aet: dicomDefaultAet
    };
  }

  function buildAuthHeaders(cfg) {
    const headers = {};
    if (cfg.orthanc_username) {
      const encoded = Buffer.from(`${cfg.orthanc_username}:${cfg.orthanc_password}`, 'utf8').toString('base64');
      headers.Authorization = `Basic ${encoded}`;
    }
    return headers;
  }

  function buildViewerUrl(orthancStudy = {}, cfg = {}) {
    const studyUid = String(
      orthancStudy.study_instance_uid || orthancStudy.dicom_study_instance_uid || orthancStudy.StudyInstanceUID || ''
    ).trim();
    const orthancStudyId = String(
      orthancStudy.orthanc_study_id || orthancStudy.ID || ''
    ).trim();
    if (!studyUid && !orthancStudyId) return null;

    const template = String(cfg.orthanc_viewer_url_template || DEFAULT_VIEWER_TEMPLATE).trim() || DEFAULT_VIEWER_TEMPLATE;
    const filled = template
      .replace(/\{studyUid\}/g, encodeURIComponent(studyUid))
      .replace(/\{orthancStudyId\}/g, encodeURIComponent(orthancStudyId));

    if (/^https?:\/\//i.test(filled)) return filled;
    const base = trimSlash(cfg.orthanc_public_url || cfg.orthanc_base_url || '');
    if (!base) return null;
    return `${base}${filled.startsWith('/') ? '' : '/'}${filled}`;
  }

  async function testConnection(override = {}) {
    const cfg = await getSettings(override);
    if (!cfg.orthanc_base_url) {
      return {
        connected: false,
        status: 'not_configured',
        error: 'لم يتم ضبط عنوان خادم Orthanc (orthanc_base_url).'
      };
    }
    try {
      const res = await fetchImpl(`${cfg.orthanc_base_url}/system`, {
        method: 'GET',
        headers: buildAuthHeaders(cfg),
        signal: AbortSignal.timeout(3000)
      });
      if (!res.ok) {
        return {
          connected: false,
          status: `http_${res.status}`,
          error: `رفض خادم Orthanc الاتصال (HTTP ${res.status}). تحقق من بيانات الدخول.`
        };
      }
      const data = await res.json().catch(() => ({}));
      return {
        connected: true,
        status: 'online',
        version: String(data.Version || ''),
        name: String(data.Name || 'Orthanc'),
        dicom_aet: String(data.DicomAet || cfg.dicom_default_aet)
      };
    } catch (err) {
      return {
        connected: false,
        status: 'offline',
        error: 'تعذر الاتصال بخادم Orthanc حالياً. تأكد من تشغيله على الشبكة المحلية.'
      };
    }
  }

  async function queryOrthancFind(cfg, queryObj) {
    const res = await fetchImpl(`${cfg.orthanc_base_url}/tools/find`, {
      method: 'POST',
      headers: {
        ...buildAuthHeaders(cfg),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        Level: 'Study',
        Expand: true,
        CaseSensitive: false,
        Query: queryObj
      }),
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) {
      throw new Error(`Orthanc /tools/find HTTP ${res.status}`);
    }
    const items = await res.json().catch(() => []);
    return Array.isArray(items) ? items : [];
  }

  function normalizeOrthancStudy(item, cfg) {
    const main = (item && item.MainDicomTags) || {};
    const pat = (item && item.PatientMainDicomTags) || {};
    const normalized = {
      orthanc_study_id: String((item && item.ID) || ''),
      study_instance_uid: String(main.StudyInstanceUID || ''),
      accession_number: String(main.AccessionNumber || ''),
      study_date: String(main.StudyDate || ''),
      study_description: String(main.StudyDescription || ''),
      modalities: String(main.ModalitiesInStudy || main.Modality || ''),
      patient_id: String(pat.PatientID || ''),
      patient_name: String(pat.PatientName || ''),
      series_count: Array.isArray(item && item.Series) ? item.Series.length : 0
    };
    normalized.viewer_url = buildViewerUrl(normalized, cfg);
    return normalized;
  }

  async function findStudiesForPatient({ accessionNumber = '', patientId = '', englishName = '' } = {}, override = {}) {
    const cfg = await getSettings(override);
    if (!cfg.orthanc_base_url) {
      return { studies: [], offline: true, error: 'عنوان خادم Orthanc غير مضبوط.' };
    }

    const attempts = [];
    const cleanAcc = String(accessionNumber || '').trim();
    const cleanPid = String(patientId || '').trim();
    const cleanName = String(englishName || '').trim();

    if (cleanAcc) attempts.push({ AccessionNumber: cleanAcc });
    if (cleanPid) attempts.push({ PatientID: cleanPid });
    if (cleanName) attempts.push({ PatientName: `*${cleanName.split(/\s+/).slice(0, 2).join('*')}*` });

    const seen = new Map();
    try {
      for (const q of attempts) {
        const found = await queryOrthancFind(cfg, q);
        for (const item of found) {
          const norm = normalizeOrthancStudy(item, cfg);
          if (norm.orthanc_study_id && !seen.has(norm.orthanc_study_id)) {
            seen.set(norm.orthanc_study_id, norm);
          }
        }
        if (seen.size > 0 && q.AccessionNumber) break;
      }
      return { studies: Array.from(seen.values()), offline: false };
    } catch (err) {
      logNonFatal('orthancService.findStudiesForPatient', err);
      return {
        studies: [],
        offline: true,
        error: 'خادم Orthanc غير متصل حالياً. يمكنك المحاولة لاحقاً دون تأثر باقي العمل.'
      };
    }
  }

  async function syncStudyLink(studyId, { orthancStudyId = '', dicomStudyInstanceUid = '' } = {}) {
    const id = Number(studyId);
    const study = await db.get(
      `SELECT s.*, p.patient_code, p.full_name, p.english_name
       FROM studies s
       INNER JOIN patients p ON p.id = s.patient_id
       WHERE s.id = ?`,
      [id]
    );
    if (!study) {
      const err = new Error('الحالة غير موجودة.');
      err.status = 404;
      throw err;
    }

    const cleanOrthancId = String(orthancStudyId || '').trim().slice(0, 80);
    const cleanUid = String(dicomStudyInstanceUid || '').trim().slice(0, 128)
      || study.dicom_study_instance_uid
      || study.study_instance_uid
      || studyInstanceUidFor(study);

    await db.run(
      `UPDATE studies
       SET orthanc_study_id = COALESCE(NULLIF(?, ''), orthanc_study_id),
           dicom_study_instance_uid = ?,
           study_instance_uid = ?,
           pacs_status = 'Images Ready',
           pacs_images_ready_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [cleanOrthancId, cleanUid, cleanUid, id]
    );

    const updated = await db.get(
      `SELECT s.*, p.patient_code, p.full_name, p.english_name
       FROM studies s
       INNER JOIN patients p ON p.id = s.patient_id
       WHERE s.id = ?`,
      [id]
    );
    const cfg = await getSettings();
    const viewerUrl = buildViewerUrl({
      orthanc_study_id: updated.orthanc_study_id,
      study_instance_uid: updated.dicom_study_instance_uid || updated.study_instance_uid
    }, cfg);

    return { study: updated, viewer_url: viewerUrl };
  }

  return {
    getSettings,
    buildViewerUrl,
    testConnection,
    findStudiesForPatient,
    syncStudyLink
  };
}

module.exports = {
  DEFAULT_VIEWER_TEMPLATE,
  createOrthancService
};
