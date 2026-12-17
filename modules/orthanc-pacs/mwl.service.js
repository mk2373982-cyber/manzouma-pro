'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  MWL_MODALITIES,
  studyInstanceUidFor,
  buildDicomWorklistBinary,
  buildOrthancWorklistTags
} = require('../../lib/worklist-format');
const { EVENTS } = require('../../lib/event-bus');
const { logNonFatal } = require('../../lib/safe-log');

function safeAccessionSlug(study) {
  return String((study && study.accession_number) || `STUDY_${study && study.id}`).replace(/[^a-zA-Z0-9_-]/g, '_');
}

function createMwlService({ db, orthancService } = {}) {
  async function writeFileAtomic(dirPath, filename, contents) {
    await fsp.mkdir(dirPath, { recursive: true });
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const tmpPath = path.join(dirPath, `.${safeName}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    const finalPath = path.join(dirPath, safeName);
    await fsp.writeFile(tmpPath, contents);
    await fsp.rename(tmpPath, finalPath);
    return finalPath;
  }

  async function enqueueWorklistEntry(study, override = {}) {
    if (!study || !study.id) {
      return { enqueued: false, skipped: true, reason: 'invalid_study' };
    }
    const cfg = await orthancService.getSettings(override);
    if (!cfg.is_radiology_mode) {
      return { enqueued: false, skipped: true, reason: 'not_radiology_mode' };
    }
    if (!cfg.mwl_enabled) {
      return { enqueued: false, skipped: true, reason: 'mwl_disabled' };
    }
    if (!MWL_MODALITIES.includes(study.modality)) {
      return { enqueued: false, skipped: true, reason: 'unsupported_modality' };
    }
    if (!cfg.mwl_worklist_dir) {
      return { enqueued: false, skipped: true, reason: 'missing_worklist_dir' };
    }

    const studyUid = study.dicom_study_instance_uid || study.study_instance_uid || studyInstanceUidFor(study);
    const enrichedStudy = {
      ...study,
      study_instance_uid: studyUid,
      english_name: String(study.english_name || study.patient_name_en || '').trim()
    };
    const settings = db && typeof db.getCenterSettings === 'function'
      ? await db.getCenterSettings().catch(() => ({}))
      : {};
    const aetSettings = { ...settings, dicom_default_aet: cfg.dicom_default_aet };

    const { tags } = buildOrthancWorklistTags(enrichedStudy, aetSettings);
    const binaryWl = buildDicomWorklistBinary(enrichedStudy, aetSettings);
    const slug = safeAccessionSlug(enrichedStudy);
    const filePath = await writeFileAtomic(cfg.mwl_worklist_dir, `${slug}.wl`, binaryWl);

    if (db && typeof db.run === 'function') {
      await db.run(
        `UPDATE studies
         SET pacs_status = 'mwl_pushed',
             worklist_sync_status = 'synced',
             mwl_pushed_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [study.id]
      ).catch((err) => logNonFatal(`mwlService.markSynced.${study.id}`, err));
      study.pacs_status = 'mwl_pushed';
      study.worklist_sync_status = 'synced';
    }

    return {
      enqueued: true,
      file_path: filePath,
      study_instance_uid: studyUid,
      dicom_aet: cfg.dicom_default_aet,
      tags
    };
  }

  async function removeWorklistEntry(study, override = {}) {
    if (!study) return { removed: false, skipped: true };
    const cfg = await orthancService.getSettings(override);
    if (!cfg.mwl_worklist_dir) return { removed: false, skipped: true };
    const slug = safeAccessionSlug(study);
    const target = path.join(cfg.mwl_worklist_dir, `${slug}.wl`);
    try {
      if (fs.existsSync(target)) {
        await fsp.unlink(target);
        return { removed: true, file_path: target };
      }
      return { removed: false, file_path: target };
    } catch (err) {
      logNonFatal(`mwlService.remove.${slug}`, err);
      return { removed: false, error: err.message };
    }
  }

  function registerMwlEventListeners({ eventBus }) {
    if (!eventBus) return () => {};

    const onStudyCreated = async (payload = {}) => {
      const rows = Array.isArray(payload.studies)
        ? payload.studies
        : (payload.study ? [payload.study] : []);
      for (const row of rows) {
        try {
          await enqueueWorklistEntry(row);
        } catch (err) {
          logNonFatal(`mwlListeners.onStudyCreated.${row && row.id}`, err);
        }
      }
    };

    const onCleanup = async (payload = {}) => {
      const study = payload.study || payload;
      if (!study || !study.id) return;
      try {
        await removeWorklistEntry(study);
      } catch (err) {
        logNonFatal(`mwlListeners.cleanup.${study.id}`, err);
      }
    };

    const onStudyUpdated = async (payload = {}) => {
      const study = payload.study || payload;
      if (!study || !study.id) return;
      if (payload.removeWorklist || ['cancelled', 'rescheduled', 'completed'].includes(study.status)) {
        await onCleanup({ study });
      }
    };

    eventBus.on(EVENTS.STUDY_CREATED, onStudyCreated);
    eventBus.on(EVENTS.STUDY_UPDATED, onStudyUpdated);
    eventBus.on(EVENTS.STUDY_CANCELLED, onCleanup);
    eventBus.on(EVENTS.REPORT_APPROVED, onCleanup);
    eventBus.on(EVENTS.PACS_MATCHED, onCleanup);

    return () => {
      eventBus.off(EVENTS.STUDY_CREATED, onStudyCreated);
      eventBus.off(EVENTS.STUDY_UPDATED, onStudyUpdated);
      eventBus.off(EVENTS.STUDY_CANCELLED, onCleanup);
      eventBus.off(EVENTS.REPORT_APPROVED, onCleanup);
      eventBus.off(EVENTS.PACS_MATCHED, onCleanup);
    };
  }

  return {
    enqueueWorklistEntry,
    removeWorklistEntry,
    registerMwlEventListeners
  };
}

module.exports = {
  safeAccessionSlug,
  createMwlService
};
