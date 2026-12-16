'use strict';

const { EVENTS } = require('../../lib/event-bus');
const { MWL_MODALITIES } = require('../../lib/worklist-format');
const { logNonFatal } = require('../../lib/safe-log');

/**
 * Subscribes the PACS module to core domain events so studies/reports routes
 * stay decoupled from DICOM Worklist (.wl) creation and cleanup.
 */
function registerPacsEventListeners({ eventBus, pacsService, db, radiologyModalities = MWL_MODALITIES }) {
  if (!eventBus || !pacsService || !db) return () => {};

  const onStudyCreated = async (payload = {}) => {
    const rows = Array.isArray(payload.studies)
      ? payload.studies
      : (payload.study ? [payload.study] : []);
    if (!rows.length) return;

    const pacsCfg = pacsService.getConfig();
    const licenseState = payload.licenseState || {};
    const activeMode = String(licenseState.facility_mode || payload.facilityMode || 'radiology').toLowerCase();
    const pacsModeEligible = activeMode === 'radiology' || activeMode === 'polyclinic';
    const pacsCapable = licenseState.capabilities ? Boolean(licenseState.capabilities.pacs) : true;

    for (const row of rows) {
      if (
        pacsModeEligible &&
        pacsCapable &&
        radiologyModalities.includes(row.modality) &&
        (pacsCfg.orthancUrl || pacsCfg.mwlDir)
      ) {
        try {
          const settings = await db.getCenterSettings();
          const mwlResult = await pacsService.pushModalityWorklist(row, settings);
          if (mwlResult.pushed) {
            await db.run(
              `UPDATE studies SET pacs_status = 'mwl_pushed', worklist_sync_status = 'synced', mwl_pushed_at = CURRENT_TIMESTAMP WHERE id = ?`,
              [row.id]
            );
            row.pacs_status = 'mwl_pushed';
            row.worklist_sync_status = 'synced';
          } else {
            await db.run(
              `UPDATE studies SET pacs_status = 'mwl_failed', worklist_sync_status = 'pending', worklist_retry_count = 0 WHERE id = ?`,
              [row.id]
            );
            row.pacs_status = 'mwl_failed';
            row.worklist_sync_status = 'pending';
          }
        } catch (mwlErr) {
          logNonFatal(`pacsListeners.onStudyCreated.study_${row.id}`, mwlErr);
          await db.run(
            `UPDATE studies SET pacs_status = 'mwl_failed', worklist_sync_status = 'pending', worklist_retry_count = 0 WHERE id = ?`,
            [row.id]
          ).catch((dbErr) => logNonFatal(`pacsListeners.markPending.study_${row.id}`, dbErr));
          row.pacs_status = 'mwl_failed';
          row.worklist_sync_status = 'pending';
        }
      } else {
        row.worklist_sync_status = 'not_applicable';
      }
    }
  };

  const cleanupWorklist = async (payload = {}) => {
    const study = payload.study || payload;
    if (!study || !study.id) return;
    if (typeof pacsService.removeModalityWorklistFile === 'function') {
      await pacsService.removeModalityWorklistFile(study);
    }
  };

  const onStudyUpdated = async (payload = {}) => {
    const study = payload.study || payload;
    if (!study || !study.id) return;
    if (payload.removeWorklist || ['cancelled', 'rescheduled', 'completed'].includes(study.status)) {
      await cleanupWorklist({ study });
    }
  };

  eventBus.on(EVENTS.STUDY_CREATED, onStudyCreated);
  eventBus.on(EVENTS.STUDY_UPDATED, onStudyUpdated);
  eventBus.on(EVENTS.STUDY_CANCELLED, cleanupWorklist);
  eventBus.on(EVENTS.REPORT_APPROVED, cleanupWorklist);

  return () => {
    eventBus.off(EVENTS.STUDY_CREATED, onStudyCreated);
    eventBus.off(EVENTS.STUDY_UPDATED, onStudyUpdated);
    eventBus.off(EVENTS.STUDY_CANCELLED, cleanupWorklist);
    eventBus.off(EVENTS.REPORT_APPROVED, cleanupWorklist);
  };
}

module.exports = {
  registerPacsEventListeners
};
