'use strict';

const { EVENTS } = require('../../lib/event-bus');

function registerOrthancPacsRoutes(app, deps) {
  const {
    orthancService,
    mwlService,
    eventBus,
    requireAuth,
    requireRoles,
    resolveStudyMiddleware,
    broadcastEvent
  } = deps;

  async function requireRadiologyMode(req, res, next) {
    try {
      const cfg = await orthancService.getSettings();
      if (!cfg.is_radiology_mode) {
        return res.status(403).json({
          error: 'وحدة ربط Orthanc PACS والـ Worklist متاحة في وضع الأشعة (radiology) فقط.',
          code: 'RADIOLOGY_MODE_ONLY',
          facility_mode: cfg.facility_mode
        });
      }
      req.orthancSettings = cfg;
      return next();
    } catch (err) {
      return res.status(500).json({ error: 'تعذر التحقق من وضع المنشأة.' });
    }
  }

  // 1. Current Orthanc & MWL status (Radiology mode only)
  app.get('/api/orthanc/status', requireAuth, requireRadiologyMode, async (req, res) => {
    const cfg = req.orthancSettings;
    if (!cfg.orthanc_enabled) {
      return res.json({
        orthanc_enabled: false,
        mwl_enabled: cfg.mwl_enabled,
        configured: Boolean(cfg.orthanc_base_url),
        dicom_default_aet: cfg.dicom_default_aet,
        viewer_url_template: cfg.orthanc_viewer_url_template,
        connected: false,
        status: 'disabled'
      });
    }
    const probe = await orthancService.testConnection();
    return res.json({
      orthanc_enabled: true,
      mwl_enabled: cfg.mwl_enabled,
      configured: Boolean(cfg.orthanc_base_url),
      dicom_default_aet: cfg.dicom_default_aet,
      viewer_url_template: cfg.orthanc_viewer_url_template,
      ...probe
    });
  });

  // 2. Admin connection test (Radiology mode only; accepts optional unsaved overrides)
  app.post('/api/orthanc/test', requireRoles('admin'), requireRadiologyMode, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const override = {};
    if (body.orthanc_base_url !== undefined) override.orthanc_base_url = body.orthanc_base_url;
    if (body.orthanc_username !== undefined) override.orthanc_username = body.orthanc_username;
    if (body.orthanc_password !== undefined && String(body.orthanc_password) !== '') {
      override.orthanc_password = body.orthanc_password;
    }
    const result = await orthancService.testConnection(override);
    return res.status(result.connected ? 200 : 502).json(result);
  });

  // 3. Find matching DICOM studies in Orthanc for a case (Radiology mode + orthanc_enabled)
  app.get('/api/studies/:id/dicom-studies', requireAuth, requireRadiologyMode, resolveStudyMiddleware, async (req, res) => {
    const cfg = req.orthancSettings;
    if (!cfg.orthanc_enabled) {
      return res.status(403).json({
        error: 'ربط Orthanc PACS غير مفعّل حالياً في إعدادات النظام.',
        code: 'ORTHANC_DISABLED'
      });
    }
    const study = req.studyRecord;
    const found = await orthancService.findStudiesForPatient({
      accessionNumber: study.accession_number,
      patientId: study.patient_code,
      englishName: study.english_name || study.full_name
    });
    const linkedUid = study.dicom_study_instance_uid || study.study_instance_uid || '';
    const linkedViewerUrl = (study.orthanc_study_id || linkedUid)
      ? orthancService.buildViewerUrl({
        orthanc_study_id: study.orthanc_study_id || '',
        study_instance_uid: linkedUid
      }, cfg)
      : null;

    return res.json({
      study_id: study.id,
      linked: Boolean(study.orthanc_study_id || study.dicom_study_instance_uid),
      orthanc_study_id: study.orthanc_study_id || null,
      dicom_study_instance_uid: study.dicom_study_instance_uid || null,
      viewer_url: linkedViewerUrl,
      offline: found.offline,
      error: found.error || null,
      studies: found.studies
    });
  });

  // 4. Link an Orthanc DICOM study to a MedCore study & clean up .wl
  app.post('/api/studies/:id/dicom-link', requireAuth, requireRadiologyMode, resolveStudyMiddleware, async (req, res) => {
    const cfg = req.orthancSettings;
    if (!cfg.orthanc_enabled) {
      return res.status(403).json({
        error: 'ربط Orthanc PACS غير مفعّل حالياً في إعدادات النظام.',
        code: 'ORTHANC_DISABLED'
      });
    }
    const orthancStudyId = String(req.body?.orthanc_study_id || '').trim();
    const dicomStudyInstanceUid = String(req.body?.dicom_study_instance_uid || req.body?.study_instance_uid || '').trim();
    if (!orthancStudyId && !dicomStudyInstanceUid) {
      return res.status(400).json({ error: 'يرجى تحديد orthanc_study_id أو dicom_study_instance_uid للربط.' });
    }
    try {
      const linked = await orthancService.syncStudyLink(req.studyRecord.id, {
        orthancStudyId,
        dicomStudyInstanceUid
      });
      await mwlService.removeWorklistEntry(linked.study);
      if (eventBus && typeof eventBus.safeEmit === 'function') {
        void eventBus.safeEmit(EVENTS.PACS_MATCHED, { study: linked.study, match_strategy: 'dicom_link' });
      }
      if (typeof broadcastEvent === 'function') {
        broadcastEvent('pacs:images_ready', {
          study_id: linked.study.id,
          accession_number: linked.study.accession_number,
          pacs_status: 'Images Ready',
          pacs_viewer_url: linked.viewer_url
        });
      }
      return res.json({
        ok: true,
        message: 'تم ربط دراسة DICOM بالحالة بنجاح.',
        study: linked.study,
        viewer_url: linked.viewer_url
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message || 'تعذر ربط الدراسة.' });
    }
  });

  // 5. Manual Worklist push (re-enqueue .wl file on demand)
  app.post('/api/studies/:id/worklist-push', requireAuth, requireRadiologyMode, resolveStudyMiddleware, async (req, res) => {
    const cfg = req.orthancSettings;
    if (!cfg.mwl_enabled) {
      return res.status(403).json({
        error: 'إرسال DICOM Worklist غير مفعّل حالياً في إعدادات النظام.',
        code: 'MWL_DISABLED'
      });
    }
    try {
      const result = await mwlService.enqueueWorklistEntry(req.studyRecord);
      if (!result.enqueued) {
        return res.status(400).json({
          error: 'تعذر إنشاء ملف Worklist. تأكد من ضبط مجلد Worklist وأن نوع الفحص من أجهزة الأشعة.',
          reason: result.reason
        });
      }
      return res.json({
        ok: true,
        message: 'تم إرسال الحالة إلى قائمة Worklist بنجاح.',
        ...result
      });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'تعذر إرسال الحالة إلى Worklist.' });
    }
  });
}

module.exports = {
  registerOrthancPacsRoutes
};
