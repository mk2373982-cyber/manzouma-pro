'use strict';

const { zipSync, strToU8 } = require('fflate');

module.exports = function registerAdminRoutes(app, {
  db,
  requireRoles,
  parsePositiveId,
  cleanText,
  parseJsonSafe,
  financeError,
  financeFail,
  recordPermissions,
  passwordPolicyError,
  closeEventStreams,
  broadcastEvent,
  pacsService,
  pacsFolderWatcher,
  normalizeOptionalHttpUrl,
  normalizeOptionalLocalDir,
  FEATURE_TOGGLE_CATALOG,
  resolveEffectiveFeatureToggles,
  setStrictProviderPrivacy,
  ALLOWED_ROLES,
  USERNAME_RE
}) {
  app.get('/api/users', requireRoles('admin'), async (_req, res) => {
    try {
      const rows = await db.all(
        `SELECT id, username, full_name, role, department, is_active, commission_type, commission_value,
                record_permissions_json, created_at, updated_at
         FROM users
         ORDER BY
           CASE role WHEN 'admin' THEN 0 WHEN 'doctor' THEN 1 ELSE 2 END,
           id ASC`
      );
      res.json(rows.map((row) => {
        const { record_permissions_json, ...rest } = row;
        return {
          ...rest,
          record_permissions: recordPermissions.resolveEffectivePermissions(row.role, record_permissions_json),
          record_permission_overrides: recordPermissions.normalizePermissionOverrides(record_permissions_json)
        };
      }));
    } catch (err) {
      console.error('GET /api/users error:', err);
      res.status(500).json({ error: 'تعذر جلب قائمة المستخدمين.' });
    }
  });

  app.get('/api/admin/record-permissions', requireRoles('admin'), (req, res) => {
    const role = ALLOWED_ROLES.includes(req.query.role) ? req.query.role : 'doctor';
    res.json({
      permissions: recordPermissions.describePermissions(role),
      role,
      roles: ALLOWED_ROLES
    });
  });

  app.put('/api/users/:id/record-permissions', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
      const target = await db.get('SELECT id, username, full_name, role, department, record_permissions_json FROM users WHERE id = ?', [id]);
      if (!target) return res.status(404).json({ error: 'المستخدم غير موجود.' });

      const incoming = req.body && (req.body.permissions || req.body.record_permissions || req.body);
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        return res.status(400).json({ error: 'بيانات الصلاحيات غير صالحة.' });
      }
      const overrides = {};
      for (const [key, value] of Object.entries(incoming)) {
        if (!recordPermissions.isRecordPermissionKey(key)) continue;
        if (typeof value === 'boolean') overrides[key] = value;
      }

      let before = {
        ...recordPermissions.resolveEffectivePermissions(target.role, target.record_permissions_json),
        department: target.department || ''
      };
      let nextDepartment = target.department || '';
      const departmentProvided = Object.hasOwn(req.body || {}, 'department');
      if (departmentProvided) {
        if (typeof req.body.department !== 'string') {
          return res.status(400).json({ error: 'القسم يجب أن يكون نصاً (اتركه فارغاً لإلغاء التقييد).' });
        }
        const raw = req.body.department.trim().toLowerCase();
        if (raw && !recordPermissions.ALL_DEPARTMENTS.includes(raw)) {
          return res.status(400).json({ error: 'القسم غير صالح.' });
        }
        nextDepartment = raw;
      }
      const after = {
        ...recordPermissions.resolveEffectivePermissions(target.role, JSON.stringify(overrides)),
        department: nextDepartment
      };

      await db.withTransaction(async (tx) => {
        const currentRow = await tx.get(
          'SELECT role, record_permissions_json, department FROM users WHERE id = ?',
          [id]
        );
        if (!currentRow) {
          const gone = financeError(404, 'المستخدم غير موجود.');
          gone.silent = true;
          throw gone;
        }
        before = {
          ...recordPermissions.resolveEffectivePermissions(currentRow.role, currentRow.record_permissions_json),
          department: currentRow.department || ''
        };
        if (departmentProvided) {
          await tx.run(
            'UPDATE users SET department = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
            [nextDepartment, id]
          );
        }
        await tx.run(
          'UPDATE users SET record_permissions_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [JSON.stringify(overrides), id]
        );
        await db.createAuditLog({
          study_id: null,
          action_type: 'edit',
          old_values: JSON.stringify(before),
          new_values: JSON.stringify(after),
          reason: `record_permissions_updated:user=${id}`,
          changed_by: req.user.id,
          approved_by: req.user.id
        }, tx);
      });
      res.json({
        message: `تم تحديث صلاحيات ملف المريض للموظف «${target.full_name}».`,
        user_id: id,
        role: target.role,
        record_permissions: after,
        record_permission_overrides: overrides,
        department: nextDepartment
      });
    } catch (err) {
      if (err && err.silent) {
        return res.status(err.status || 404).json({ error: err.message });
      }
      console.error('PUT /api/users/:id/record-permissions error:', err);
      res.status(500).json({ error: 'تعذر حفظ صلاحيات ملف المريض.' });
    }
  });

  app.post('/api/users', requireRoles('admin'), async (req, res) => {
    try {
      const username = cleanText(req.body.username, 40).toLowerCase();
      const full_name = cleanText(req.body.full_name, 120);
      const role = cleanText(req.body.role, 20);
      const password = typeof req.body.password === 'string' ? req.body.password : '';

      if (!USERNAME_RE.test(username)) {
        return res.status(400).json({ error: 'اسم المستخدم يجب أن يكون بالإنجليزية (3–40 حرفاً/رقماً بدون مسافات).' });
      }
      if (!full_name || full_name.length < 2) {
        return res.status(400).json({ error: 'الاسم الكامل للموظف مطلوب (حرفين على الأقل).' });
      }
      if (!ALLOWED_ROLES.includes(role)) {
        return res.status(400).json({ error: 'صلاحية المستخدم غير صالحة (admin, reception, doctor).' });
      }
      const createPolicyError = passwordPolicyError(password);
      if (createPolicyError) {
        return res.status(400).json({ error: createPolicyError });
      }

      const existing = await db.get(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`, [username]);
      if (existing) {
        return res.status(409).json({ error: 'اسم المستخدم مسجل مسبقاً. اختر اسماً آخر.' });
      }

      const passwordHash = db.hashPassword(password);
      const result = await db.run(
        `INSERT INTO users (username, password_hash, full_name, role, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [username, passwordHash, full_name, role]
      );
      const created = await db.get(
        `SELECT id, username, full_name, role, is_active, commission_type, commission_value, created_at, updated_at FROM users WHERE id = ?`,
        [result.lastID]
      );
      res.status(201).json({ ...created, message: `تم إنشاء حساب الموظف "${full_name}" بنجاح.` });
    } catch (err) {
      console.error('POST /api/users error:', err);
      res.status(500).json({ error: 'تعذر إضافة المستخدم الجديد.' });
    }
  });

  app.put('/api/users/:id/password', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });

      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const resetPolicyError = passwordPolicyError(password);
      if (resetPolicyError) {
        return res.status(400).json({ error: resetPolicyError });
      }

      const existing = await db.get(`SELECT id, username, full_name FROM users WHERE id = ?`, [id]);
      if (!existing) return res.status(404).json({ error: 'المستخدم غير موجود.' });

      const passwordHash = db.hashPassword(password);
      await db.run(
        `UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [passwordHash, id]
      );

      if (id === req.user.id && req.sessionTokenHash) {
        await db.run(`DELETE FROM user_sessions WHERE user_id = ? AND token_hash != ?`, [id, req.sessionTokenHash]);
        closeEventStreams({ userId: id, exceptTokenHash: req.sessionTokenHash });
      } else {
        await db.run(`DELETE FROM user_sessions WHERE user_id = ?`, [id]);
        closeEventStreams({ userId: id });
      }

      res.json({ message: `تم تحديث كلمة مرور "${existing.full_name}" بنجاح.` });
    } catch (err) {
      console.error('PUT /api/users/:id/password error:', err);
      res.status(500).json({ error: 'تعذر تحديث كلمة المرور.' });
    }
  });

  async function requireActiveAccountAdmin(tx, id) {
    const actor = await tx.get("SELECT id FROM users WHERE id = ? AND role = 'admin' AND is_active = 1", [id]);
    if (!actor) throw Object.assign(new Error('لم يعد حساب المدير نشطاً. أعد تسجيل الدخول.'), { status: 403 });
  }

  async function protectLastAdmin(tx, target) {
    if (target.role !== 'admin' || Number(target.is_active) !== 1) return;
    const row = await tx.get("SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = 1 AND id != ?", [target.id]);
    if (!row || row.count === 0) throw Object.assign(new Error('يجب الإبقاء على حساب مدير نشط واحد على الأقل في النظام.'), { status: 400 });
  }

  app.delete('/api/users/:id', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
      const deleted = await db.withTransaction(async (tx) => {
        await requireActiveAccountAdmin(tx, req.user.id);
        const target = await tx.get('SELECT id, username, full_name, role, is_active FROM users WHERE id = ?', [id]);
        if (!target) throw Object.assign(new Error('المستخدم غير موجود.'), { status: 404 });
        if (id === req.user.id) throw Object.assign(new Error('لا يمكنك حذف حسابك الحالي أثناء تسجيل الدخول.'), { status: 400 });
        await protectLastAdmin(tx, target);

        const references = [
          ['studies', 'assigned_doctor_id = ? OR performing_provider_id = ? OR collected_by = ? OR receipt_printed_by = ?', [id, id, id, id]],
          ['approval_requests', 'requested_by = ? OR reviewed_by = ?', [id, id]],
          ['study_audit_logs', 'changed_by = ? OR approved_by = ?', [id, id]],
          ['report_reviews', 'user_id = ?', [id]],
          ['report_deliveries', 'user_id = ?', [id]],
          ['whatsapp_dispatches', 'user_id = ?', [id]],
          ['finance_shifts', 'employee_id = ? OR closed_by = ?', [id, id]],
          ['study_payments', 'collected_by = ?', [id]],
          ['doctor_payouts', 'doctor_id = ? OR paid_by = ?', [id, id]],
          ['daily_expenses', 'employee_id = ?', [id]]
        ];
        for (const [table, condition, params] of references) {
          if (await tx.get(`SELECT 1 FROM ${table} WHERE ${condition} LIMIT 1`, params)) {
            throw Object.assign(new Error('لا يمكن حذف الحساب لارتباطه بفحوصات أو سجلات طبية أو مالية أو سجل مراجعة. يمكنك تعطيله مع الاحتفاظ بالسجلات.'), {
              status: 409, code: 'USER_HAS_HISTORY'
            });
          }
        }
        await tx.run('DELETE FROM users WHERE id = ?', [id]);
        return target;
      });
      closeEventStreams({ userId: id });
      res.json({ id, message: `تم حذف حساب "${deleted.full_name}" نهائياً وإلغاء جلساته النشطة.` });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
      if (err.code === 'SQLITE_CONSTRAINT') return res.status(409).json({ error: 'الحساب مرتبط بسجلات لا يمكن حذفها؛ يمكنك تعطيله بدلاً من ذلك.', code: 'USER_HAS_HISTORY' });
      console.error('DELETE /api/users/:id error:', err);
      res.status(500).json({ error: 'تعذر حذف الحساب.' });
    }
  });

  app.put('/api/users/:id/toggle', requireRoles('admin'), async (req, res) => {
    try {
      const id = parsePositiveId(req.params.id);
      if (!id) return res.status(400).json({ error: 'معرّف المستخدم غير صالح.' });
      const updated = await db.withTransaction(async (tx) => {
        await requireActiveAccountAdmin(tx, req.user.id);
        const existing = await tx.get('SELECT id, role, is_active FROM users WHERE id = ?', [id]);
        if (!existing) throw Object.assign(new Error('المستخدم غير موجود.'), { status: 404 });
        const nextActive = req.body.is_active !== undefined
          ? (Number(req.body.is_active) === 1 || req.body.is_active === true ? 1 : 0)
          : (Number(existing.is_active) === 1 ? 0 : 1);
        if (id === req.user.id && nextActive === 0) throw Object.assign(new Error('لا يمكنك تعطيل حسابك الحالي أثناء تسجيل الدخول.'), { status: 400 });
        if (nextActive === 0) await protectLastAdmin(tx, existing);
        await tx.run('UPDATE users SET is_active = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextActive, id]);
        if (nextActive === 0) await tx.run('DELETE FROM user_sessions WHERE user_id = ?', [id]);
        return tx.get('SELECT id, username, full_name, role, is_active, commission_type, commission_value, created_at, updated_at FROM users WHERE id = ?', [id]);
      });
      if (Number(updated.is_active) === 0) closeEventStreams({ userId: id });
      res.json({
        ...updated,
        message: Number(updated.is_active) === 1
          ? `تم تفعيل حساب "${updated.full_name}" بنجاح.`
          : `تم تعطيل حساب "${updated.full_name}" وإلغاء جلساته النشطة.`
      });
    } catch (err) {
      if (err.status) return res.status(err.status).json({ error: err.message });
      console.error('PUT /api/users/:id/toggle error:', err);
      res.status(500).json({ error: 'تعذر تحديث حالة الحساب.' });
    }
  });

  app.get('/api/admin/pacs/config', requireRoles('admin'), async (_req, res) => {
    try {
      const settings = await db.getCenterSettings();
      const rawSaved = parseJsonSafe(settings.pacs_config_json, {});
      const { orthanc_pass: savedPass, ...safeSaved } = rawSaved && typeof rawSaved === 'object' ? rawSaved : {};
      const effective = pacsService.getConfig();
      res.json({
        saved: safeSaved,
        orthanc_pass_set: Boolean(savedPass),
        effective: {
          orthanc_url: effective.orthancUrl,
          orthanc_public_url: effective.orthancPublicUrl,
          orthanc_user: effective.orthancUser,
          orthanc_pass_set: Boolean(effective.orthancPass || savedPass),
          orthanc_mwl_dir: effective.mwlDir,
          pacs_viewer_type: effective.viewerType,
          ohif_viewer_url: effective.ohifViewerUrl,
          orthanc_stone_url: effective.stoneViewerUrl,
          pacs_watch_dir: pacsFolderWatcher.getActiveDir()
        }
      });
    } catch (err) {
      res.status(500).json({ error: err.message || 'تعذر قراءة إعدادات PACS.' });
    }
  });

  app.put('/api/admin/pacs/config', requireRoles('admin'), async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const currentSettings = await db.getCenterSettings();
      const prev = parseJsonSafe(currentSettings.pacs_config_json, {});
      const next = {
        orthanc_enabled: body.orthanc_enabled !== undefined ? Boolean(body.orthanc_enabled) : Boolean(prev.orthanc_enabled),
        orthanc_base_url: normalizeOptionalHttpUrl(body.orthanc_base_url ?? body.orthanc_url ?? prev.orthanc_base_url ?? prev.orthanc_url, 'ORTHANC_BASE_URL'),
        orthanc_url: normalizeOptionalHttpUrl(body.orthanc_url ?? body.orthanc_base_url ?? prev.orthanc_url ?? prev.orthanc_base_url, 'ORTHANC_URL'),
        orthanc_public_url: normalizeOptionalHttpUrl(body.orthanc_public_url ?? prev.orthanc_public_url, 'ORTHANC_PUBLIC_URL'),
        orthanc_username: String(body.orthanc_username ?? body.orthanc_user ?? prev.orthanc_username ?? prev.orthanc_user ?? '').trim().slice(0, 120),
        orthanc_user: String(body.orthanc_user ?? body.orthanc_username ?? prev.orthanc_user ?? prev.orthanc_username ?? '').trim().slice(0, 120),
        orthanc_password: (body.orthanc_password ?? body.orthanc_pass) !== undefined && String(body.orthanc_password ?? body.orthanc_pass) !== ''
          ? String(body.orthanc_password ?? body.orthanc_pass).slice(0, 200)
          : String(prev.orthanc_password ?? prev.orthanc_pass ?? ''),
        orthanc_pass: (body.orthanc_pass ?? body.orthanc_password) !== undefined && String(body.orthanc_pass ?? body.orthanc_password) !== ''
          ? String(body.orthanc_pass ?? body.orthanc_password).slice(0, 200)
          : String(prev.orthanc_pass ?? prev.orthanc_password ?? ''),
        orthanc_viewer_url_template: String(body.orthanc_viewer_url_template ?? prev.orthanc_viewer_url_template ?? '/stone-webviewer/index.html?study={studyUid}').trim().slice(0, 300),
        mwl_enabled: body.mwl_enabled !== undefined ? Boolean(body.mwl_enabled) : Boolean(prev.mwl_enabled),
        mwl_worklist_dir: normalizeOptionalLocalDir(body.mwl_worklist_dir ?? body.orthanc_mwl_dir ?? prev.mwl_worklist_dir ?? prev.orthanc_mwl_dir, 'MWL_WORKLIST_DIR'),
        orthanc_mwl_dir: normalizeOptionalLocalDir(body.orthanc_mwl_dir ?? body.mwl_worklist_dir ?? prev.orthanc_mwl_dir ?? prev.mwl_worklist_dir, 'ORTHANC_MWL_DIR'),
        dicom_default_aet: String(body.dicom_default_aet ?? prev.dicom_default_aet ?? 'ORTHANC').trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'ORTHANC',
        pacs_viewer_type: String(body.pacs_viewer_type ?? prev.pacs_viewer_type ?? 'ohif').trim().toLowerCase() === 'stone' ? 'stone' : 'ohif',
        ohif_viewer_url: normalizeOptionalHttpUrl(body.ohif_viewer_url ?? prev.ohif_viewer_url, 'OHIF_VIEWER_URL'),
        orthanc_stone_url: normalizeOptionalHttpUrl(body.orthanc_stone_url ?? prev.orthanc_stone_url, 'ORTHANC_STONE_URL'),
        pacs_watch_dir: normalizeOptionalLocalDir(body.pacs_watch_dir ?? prev.pacs_watch_dir, 'مجلد مراقبة الصور')
      };
      await db.run(`UPDATE center_settings SET pacs_config_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1`, [JSON.stringify(next)]);
      pacsService.setOverrides(next);
      pacsFolderWatcher.configure(next.pacs_watch_dir);
      const { orthanc_pass: storedPass, ...safeNext } = next;
      await db.createAuditLog({
        study_id: null,
        action_type: 'edit',
        old_values: '{}',
        new_values: JSON.stringify({ event: 'pacs_config_updated', ...safeNext }),
        reason: 'pacs_config_updated',
        changed_by: req.user.id,
        approved_by: req.user.id
      });
      res.json({ ok: true, saved: safeNext, orthanc_pass_set: Boolean(storedPass) });
    } catch (err) {
      financeFail(res, err, 'تعذر حفظ إعدادات PACS.');
    }
  });

  app.post('/api/admin/pacs/test', requireRoles('admin'), async (_req, res) => {
    try {
      const health = await pacsService.checkHealth();
      res.json({ ok: true, ...health });
    } catch (err) {
      res.status(500).json({ ok: false, reachable: false, error: err.message || 'تعذر الاتصال بخادم Orthanc.' });
    }
  });

  app.get('/api/admin/pacs/setup-bundle', requireRoles('admin'), async (req, res) => {
    try {
      const cfg = pacsService.getConfig();
      const hostHeader = String(req.get('host') || '127.0.0.1:3000');
      const proto = req.protocol === 'https' ? 'https' : 'http';
      const webhookUrl = `${proto}://${hostHeader}/api/pacs/webhook`;
      const secretVal = cfg.webhookSecret || 'CHANGE_ME_PACS_SECRET';
      const mwlDir = cfg.mwlDir || 'C:\\Manzouma\\worklists';

      const luaScript = [
        '-- MedCore / Manzouma RIS <-> Orthanc PACS Auto-Notification Script',
        '-- Place this file next to orthanc.json and add it to "LuaScripts": ["orthanc-webhook.lua"]',
        `local WEBHOOK_URL = "${webhookUrl.replace(/"/g, '\\"')}"`,
        `local WEBHOOK_SECRET = "${secretVal.replace(/"/g, '\\"')}"`,
        '',
        'function OnStableStudy(studyId, tags, metadata)',
        '  local study = ParseJson(RestApiGet("/studies/" .. studyId))',
        '  local main = study["MainDicomTags"] or {}',
        '  local pat = study["PatientMainDicomTags"] or {}',
        '  local payload = DumpJson({',
        '    OrthancStudyId = studyId,',
        '    StudyInstanceUID = main["StudyInstanceUID"] or "",',
        '    AccessionNumber = main["AccessionNumber"] or "",',
        '    PatientID = pat["PatientID"] or "",',
        '    PatientName = pat["PatientName"] or "",',
        '    Modality = main["ModalitiesInStudy"] or main["Modality"] or "",',
        '    StudyDescription = main["StudyDescription"] or ""',
        '  })',
        '  local headers = {',
        '    ["Content-Type"] = "application/json",',
        '    ["X-Pacs-Secret"] = WEBHOOK_SECRET',
        '  }',
        '  local resp = HttpPost(WEBHOOK_URL, payload, headers)',
        '  print("Manzouma webhook response for study " .. studyId .. ": " .. tostring(resp))',
        'end',
        ''
      ].join('\n');

      const worklistSnippet = JSON.stringify({
        Worklists: {
          Enable: true,
          Database: mwlDir,
          FilterIssuerAet: false,
          LimitAnswers: 100
        },
        LuaScripts: ['orthanc-webhook.lua'],
        DicomModalities: {
          CR_AET: ['CR_AET', '192.168.1.50', 104],
          CT_AET: ['CT_AET', '192.168.1.51', 104],
          MR_AET: ['MR_AET', '192.168.1.52', 104],
          US_AET: ['US_AET', '192.168.1.53', 104]
        }
      }, null, 2);

      const readmeTxt = [
        'MedCore / Manzouma — Orthanc PACS & DICOM Modality Worklist Setup',
        '==================================================================',
        '1. Copy orthanc-webhook.lua into your Orthanc Configuration folder.',
        '2. Merge orthanc-worklist-snippet.json into your orthanc.json.',
        `3. Ensure Worklists.Database matches your MedCore MWL folder: ${mwlDir}`,
        `4. Webhook target: ${webhookUrl}`,
        '5. Restart the Orthanc Windows service and test connection from MedCore Admin -> PACS.',
        ''
      ].join('\n');

      if (String(req.query.format || '').toLowerCase() === 'json') {
        return res.json({
          ok: true,
          webhook_url: webhookUrl,
          mwl_dir: mwlDir,
          files: {
            'orthanc-webhook.lua': luaScript,
            'orthanc-worklist-snippet.json': worklistSnippet,
            'README-SETUP.txt': readmeTxt
          }
        });
      }

      const zipBytes = Buffer.from(zipSync({
        'orthanc-webhook.lua': strToU8(luaScript),
        'orthanc-worklist-snippet.json': strToU8(worklistSnippet),
        'README-SETUP.txt': strToU8(readmeTxt)
      }));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="manzouma-orthanc-setup.zip"');
      return res.send(zipBytes);
    } catch (err) {
      financeFail(res, err, 'تعذر توليد حزمة إعداد Orthanc PACS.');
    }
  });

  app.put('/api/admin/facility-mode', requireRoles('admin'), async (req, res) => {
    try {
      const rawMode = String(req.body?.facility_mode || '').trim().toLowerCase();
      const settings = await db.setFacilityMode(rawMode);
      await db.createAuditLog({
        study_id: null,
        action_type: 'edit',
        old_values: '{}',
        new_values: JSON.stringify({ event: 'facility_mode_changed', facility_mode: settings.facility_mode }),
        reason: 'facility_mode_changed',
        changed_by: req.user.id,
        approved_by: req.user.id
      });
      broadcastEvent('settings:updated', settings);
      res.json({
        ok: true,
        facility_mode: settings.facility_mode,
        settings
      });
    } catch (err) {
      const status = err && Number.isInteger(err.status) ? err.status : 500;
      res.status(status).json({ error: err.message || 'تعذر تغيير نوع المنشأة.' });
    }
  });

  app.put('/api/admin/feature-toggles', requireRoles('admin'), async (req, res) => {
    try {
      const current = await db.getCenterSettings();
      const mode = current.facility_mode || current.facility_type || 'radiology';
      const existingObj = parseJsonSafe(current.feature_toggles_json, {});
      const incoming = (req.body && typeof req.body.feature_toggles === 'object' && req.body.feature_toggles !== null)
        ? req.body.feature_toggles
        : (req.body && typeof req.body.toggles === 'object' && req.body.toggles !== null
          ? req.body.toggles
          : (req.body && typeof req.body === 'object' ? req.body : {}));
      const updatedObj = { ...existingObj };
      for (const item of FEATURE_TOGGLE_CATALOG) {
        if (typeof incoming[item.key] === 'boolean') {
          updatedObj[item.key] = incoming[item.key];
        }
      }
      await db.run(
        `UPDATE center_settings SET feature_toggles_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1`,
        [JSON.stringify(updatedObj)]
      );
      await db.createAuditLog({
        study_id: null,
        action_type: 'edit',
        old_values: JSON.stringify(existingObj),
        new_values: JSON.stringify(updatedObj),
        reason: 'feature_toggles_updated',
        changed_by: req.user.id,
        approved_by: req.user.id
      });
      const settings = await db.getCenterSettings();
      const resolved = resolveEffectiveFeatureToggles(mode, settings.feature_toggles_json);
      const payload = {
        ...settings,
        feature_toggles: resolved.toggles,
        available_feature_toggles: resolved.available
      };
      setStrictProviderPrivacy(Boolean(resolved.toggles.strict_provider_privacy));
      broadcastEvent('settings:updated', payload);
      res.json({
        message: 'تم حفظ إعدادات ميزات التشغيل بنجاح.',
        feature_toggles: resolved.toggles,
        available_feature_toggles: resolved.available,
        settings: payload
      });
    } catch (err) {
      console.error('PUT /api/admin/feature-toggles error:', err);
      res.status(500).json({ error: 'تعذر حفظ ميزات التشغيل.' });
    }
  });
};
