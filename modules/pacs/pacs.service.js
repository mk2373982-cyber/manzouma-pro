'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  MWL_MODALITIES,
  isValidDicomUid,
  studyInstanceUidFor,
  buildOrthancWorklistTags,
  buildDicomWorklistBinary
} = require('../../lib/worklist-format');
const { logNonFatal } = require('../../lib/safe-log');

function trimTrailingSlash(urlStr) {
  return String(urlStr || '').trim().replace(/\/+$/, '');
}

function sha256Buffer(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest();
}

function isLoopbackAddress(ip) {
  const raw = String(ip || '').trim();
  return raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1';
}

function appendQueryParam(baseUrl, key, value) {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

function createOrthancPacsService({ env = process.env, fetchImpl = fetch } = {}) {
  let runtimeOverrides = {};

  function setOverrides(next = {}) {
    runtimeOverrides = next && typeof next === 'object' ? { ...next } : {};
  }

  function pick(overrideKey, envKey, fallback = '') {
    const ov = runtimeOverrides && runtimeOverrides[overrideKey] !== undefined
      ? String(runtimeOverrides[overrideKey] || '').trim()
      : '';
    if (ov) return ov;
    return String(env[envKey] || fallback).trim();
  }

  function getConfig() {
    const orthancUrl = trimTrailingSlash(pick('orthanc_url', 'ORTHANC_URL'));
    const orthancPublicUrl = trimTrailingSlash(pick('orthanc_public_url', 'ORTHANC_PUBLIC_URL') || orthancUrl);
    const orthancUser = pick('orthanc_user', 'ORTHANC_USER');
    const orthancPass = runtimeOverrides.orthanc_pass !== undefined && String(runtimeOverrides.orthanc_pass) !== ''
      ? String(runtimeOverrides.orthanc_pass)
      : String(env.ORTHANC_PASS || '');
    const mwlDir = pick('orthanc_mwl_dir', 'ORTHANC_MWL_DIR');
    const webhookSecret = pick('orthanc_webhook_secret', 'ORTHANC_WEBHOOK_SECRET');
    const viewerType = pick('pacs_viewer_type', 'PACS_VIEWER_TYPE', 'ohif').toLowerCase() === 'stone' ? 'stone' : 'ohif';
    const ohifViewerUrl = trimTrailingSlash(pick('ohif_viewer_url', 'OHIF_VIEWER_URL'));
    const stoneViewerUrl = trimTrailingSlash(pick('orthanc_stone_url', 'ORTHANC_STONE_URL'));
    return {
      orthancUrl,
      orthancPublicUrl,
      orthancUser,
      orthancPass,
      mwlDir,
      webhookSecret,
      viewerType,
      ohifViewerUrl,
      stoneViewerUrl,
      configured: Boolean(orthancUrl || mwlDir || ohifViewerUrl || stoneViewerUrl)
    };
  }

  function buildAuthHeaders(cfg = getConfig()) {
    const headers = {};
    if (cfg.orthancUser) {
      const encoded = Buffer.from(`${cfg.orthancUser}:${cfg.orthancPass}`, 'utf8').toString('base64');
      headers.Authorization = `Basic ${encoded}`;
    }
    return headers;
  }

  async function writeWorklistFileAtomic(dirPath, filename, contents) {
    await fsp.mkdir(dirPath, { recursive: true });
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const tmpPath = path.join(dirPath, `.${safeName}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    const finalPath = path.join(dirPath, safeName);
    await fsp.writeFile(tmpPath, contents);
    await fsp.rename(tmpPath, finalPath);
    return finalPath;
  }

  async function pushModalityWorklist(study, settings = {}) {
    const studyInstanceUid = studyInstanceUidFor(study);
    if (!study || !MWL_MODALITIES.includes(study.modality)) {
      return { pushed: false, skipped: true, reason: 'unsupported_modality', studyInstanceUid };
    }

    const cfg = getConfig();
    if (!cfg.orthancUrl && !cfg.mwlDir) {
      return { pushed: false, skipped: true, reason: 'not_configured', studyInstanceUid };
    }

    const { dicomModality, tags } = buildOrthancWorklistTags(study, settings);
    const safeAcc = String(study.accession_number || `STUDY_${study.id}`).replace(/[^a-zA-Z0-9_-]/g, '_');

    if (cfg.orthancUrl) {
      const headers = {
        ...buildAuthHeaders(cfg),
        'Content-Type': 'application/json'
      };

      // 1. Try Orthanc REST Modality Worklist creation endpoint (/worklists/create)
      const createRes = await fetchImpl(`${cfg.orthancUrl}/worklists/create`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          Tags: tags,
          AccessionNumber: study.accession_number,
          PatientID: String(study.patient_code || study.patient_id || ''),
          StudyInstanceUID: studyInstanceUid,
          Modality: dicomModality
        }),
        signal: AbortSignal.timeout(4000)
      });

      if (createRes.ok) {
        if (cfg.mwlDir) {
          const binaryWl = buildDicomWorklistBinary(study, settings);
          await writeWorklistFileAtomic(cfg.mwlDir, `${safeAcc}.wl`, binaryWl);
        }
        return { pushed: true, method: 'orthanc_worklists_rest', studyInstanceUid };
      }

      // 2. Fallback: synthesize binary DICOM .wl via Orthanc /tools/create-dicom
      if (createRes.status === 404) {
        const dicomRes = await fetchImpl(`${cfg.orthancUrl}/tools/create-dicom`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ Tags: tags, Force: true }),
          signal: AbortSignal.timeout(4000)
        });
        if (!dicomRes.ok) {
          throw new Error(`Orthanc /tools/create-dicom failed with HTTP ${dicomRes.status}`);
        }
        const rawDicomBytes = Buffer.from(await dicomRes.arrayBuffer());
        if (cfg.mwlDir) {
          const outBytes = rawDicomBytes.length > 0 ? rawDicomBytes : buildDicomWorklistBinary(study, settings);
          await writeWorklistFileAtomic(cfg.mwlDir, `${safeAcc}.wl`, outBytes);
        }
        return { pushed: true, method: 'orthanc_create_dicom', studyInstanceUid };
      }

      throw new Error(`Orthanc MWL push failed with HTTP ${createRes.status}`);
    }

    // Local/shared MWL directory mode without Orthanc REST URL: emit true binary DICOM Part 10 .wl
    const binaryWl = buildDicomWorklistBinary(study, settings);
    await writeWorklistFileAtomic(cfg.mwlDir, `${safeAcc}.wl`, binaryWl);
    return { pushed: true, method: 'mwl_directory', studyInstanceUid };
  }

  async function removeModalityWorklistFile(study) {
    if (!study) return { removed: false, skipped: true };
    const cfg = getConfig();
    if (!cfg.mwlDir) return { removed: false, skipped: true };
    const safeAcc = String(study.accession_number || `STUDY_${study.id}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    let removed = false;
    for (const ext of ['.wl', '.mwl.json']) {
      const target = path.join(cfg.mwlDir, `${safeAcc}${ext}`);
      try {
        if (fs.existsSync(target)) {
          await fsp.unlink(target);
          removed = true;
        }
      } catch (err) {
        logNonFatal(`orthancPacs.removeWorklist.${safeAcc}`, err);
      }
    }
    return { removed };
  }

  async function fetchOrthancStudyDetails(orthancStudyId) {
    const cfg = getConfig();
    if (!cfg.orthancUrl || !/^[A-Za-z0-9_-]{4,80}$/.test(String(orthancStudyId || ''))) {
      return null;
    }
    try {
      const res = await fetchImpl(`${cfg.orthancUrl}/studies/${encodeURIComponent(orthancStudyId)}`, {
        method: 'GET',
        headers: buildAuthHeaders(cfg),
        signal: AbortSignal.timeout(4000)
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data || typeof data !== 'object') return null;
      const main = data.MainDicomTags || {};
      const pat = data.PatientMainDicomTags || {};
      return {
        orthancStudyId: String(data.ID || orthancStudyId),
        studyInstanceUid: main.StudyInstanceUID || '',
        accessionNumber: main.AccessionNumber || '',
        patientId: pat.PatientID || '',
        patientName: pat.PatientName || '',
        modality: main.ModalitiesInStudy || main.Modality || '',
        studyDescription: main.StudyDescription || ''
      };
    } catch (_) {
      return null;
    }
  }

  async function deleteOrthancStudy(orthancStudyId) {
    const cfg = getConfig();
    const cleanId = String(orthancStudyId || '').trim();
    if (!cfg.orthancUrl || !/^[A-Za-z0-9_-]{4,80}$/.test(cleanId)) {
      return { deleted: false, skipped: true };
    }
    try {
      const res = await fetchImpl(`${cfg.orthancUrl}/studies/${encodeURIComponent(cleanId)}`, {
        method: 'DELETE',
        headers: buildAuthHeaders(cfg),
        signal: AbortSignal.timeout(4000)
      });
      return { deleted: Boolean(res.ok || res.status === 404), status: res.status };
    } catch (err) {
      return { deleted: false, error: err.message || 'Orthanc delete timeout/error' };
    }
  }

  async function checkHealth() {
    const cfg = getConfig();
    if (!cfg.orthancUrl) {
      return {
        configured: cfg.configured,
        reachable: false,
        status: cfg.mwlDir ? 'mwl_directory_only' : 'not_configured'
      };
    }
    try {
      const res = await fetchImpl(`${cfg.orthancUrl}/system`, {
        method: 'GET',
        headers: buildAuthHeaders(cfg),
        signal: AbortSignal.timeout(4000)
      });
      return {
        configured: true,
        reachable: Boolean(res.ok),
        status: res.ok ? 'online' : `http_${res.status}`
      };
    } catch (err) {
      return {
        configured: true,
        reachable: false,
        status: 'offline',
        error: err.message || 'timeout'
      };
    }
  }

  function verifyWebhookAuth(req, resolvedUser = null) {
    const cfg = getConfig();
    if (cfg.webhookSecret) {
      const bearer = String(req.headers.authorization || '').startsWith('Bearer ')
        ? String(req.headers.authorization).slice(7).trim()
        : '';
      const supplied = String(req.headers['x-pacs-secret'] || bearer || '').trim();
      if (!supplied) return false;
      return crypto.timingSafeEqual(sha256Buffer(supplied), sha256Buffer(cfg.webhookSecret));
    }
    if (resolvedUser && ['admin', 'doctor'].includes(resolvedUser.role)) {
      return true;
    }
    return isLoopbackAddress(req.ip || req.socket?.remoteAddress || '');
  }

  function buildViewerUrls(study) {
    if (!study) {
      return { viewerUrl: null, ohifUrl: null, stoneUrl: null, viewerType: 'ohif' };
    }
    const cfg = getConfig();
    const uid = isValidDicomUid(study.study_instance_uid)
      ? study.study_instance_uid.trim()
      : studyInstanceUidFor(study);

    const ohifBase = cfg.ohifViewerUrl || (cfg.orthancPublicUrl ? `${cfg.orthancPublicUrl}/ohif/viewer` : '');
    const stoneBase = cfg.stoneViewerUrl || (cfg.orthancPublicUrl ? `${cfg.orthancPublicUrl}/stone-webviewer/index.html` : '');

    const ohifUrl = ohifBase ? appendQueryParam(ohifBase, 'StudyInstanceUIDs', uid) : null;
    const stoneUrl = stoneBase ? appendQueryParam(stoneBase, 'study', uid) : null;

    let viewerUrl = null;
    if (cfg.viewerType === 'stone') {
      viewerUrl = stoneUrl || ohifUrl;
    } else {
      viewerUrl = ohifUrl || stoneUrl;
    }

    return {
      viewerUrl,
      ohifUrl,
      stoneUrl,
      viewerType: cfg.viewerType,
      configured: Boolean(viewerUrl),
      hasLocalMwlDir: Boolean(cfg.mwlDir && fs.existsSync(cfg.mwlDir))
    };
  }

  return {
    getConfig,
    setOverrides,
    pushModalityWorklist,
    removeModalityWorklistFile,
    fetchOrthancStudyDetails,
    deleteOrthancStudy,
    checkHealth,
    verifyWebhookAuth,
    buildViewerUrls
  };
}

module.exports = {
  createOrthancPacsService,
  isValidDicomUid
};
