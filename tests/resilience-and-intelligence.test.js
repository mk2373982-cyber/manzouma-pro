'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/server');

test('Phase 1.1: X-Idempotency-Key deduplicates retried mutations without creating duplicate records', { timeout: 60000 }, async (t) => {
  const env = await startTestServer(t, { RIS_SOFFICE_PATH: '/nonexistent/soffice' });
  const admin = await env.login('admin', 'testadmin');
  const key = 'idm-test-patient-0001';

  const first = await env.call('/api/patients', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    headers: { 'X-Idempotency-Key': key },
    body: { full_name: 'مريض منع التكرار', age: 30, gender: 'ذكر', phone: '01011112222' }
  });

  const replay = await env.call('/api/patients', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    headers: { 'X-Idempotency-Key': key },
    body: { full_name: 'مريض منع التكرار', age: 30, gender: 'ذكر', phone: '01011112222' }
  });

  assert.equal(replay.data.id, first.data.id, 'Replayed response must return exact same patient id');
  assert.equal(replay.data.patient_code, first.data.patient_code);

  const countRows = await env.all("SELECT COUNT(*) AS c FROM patients WHERE full_name = 'مريض منع التكرار'");
  assert.equal(Number(countRows[0].c), 1, 'Database must contain only 1 patient row');
});

test('Phase 1.2: /api/health & PACS worklist queue adapt to facility_mode (radiology vs lab/clinic)', { timeout: 60000 }, async (t) => {
  // Point Orthanc at an unreachable local port so PACS push fails gracefully without blocking booking
  const env = await startTestServer(t, {
    RIS_SOFFICE_PATH: '/nonexistent/soffice',
    ORTHANC_URL: 'http://127.0.0.1:19999'
  });
  const admin = await env.login('admin', 'testadmin');

  // 1. In radiology mode: health reports WAL + integrity ok + orthanc_pacs applicable
  const radHealth = (await env.call('/api/health', { cookie: admin })).data;
  assert.equal(radHealth.ok, true);
  assert.equal(radHealth.facility_mode, 'radiology');
  assert.equal(radHealth.database.wal_mode, true);
  assert.equal(radHealth.database.integrity, 'ok');
  assert.notEqual(radHealth.services.orthanc_pacs.status, 'not_applicable');

  // Registering CT when Orthanc is down must NOT fail booking; queues as worklist_sync_status='pending'
  const radStudy = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'مريض أشعة بدون باكس',
      age: 40,
      gender: 'ذكر',
      modality: 'CT',
      study_name: 'CT Brain',
      price: 400,
      paid_amount: 400
    }
  })).data;
  assert.equal(radStudy.worklist_sync_status, 'pending');
  const dbRadRow = (await env.all('SELECT worklist_sync_status, worklist_retry_count FROM studies WHERE id = ?', [radStudy.id]))[0];
  assert.equal(dbRadRow.worklist_sync_status, 'pending');
  assert.equal(Number(dbRadRow.worklist_retry_count), 0);

  // 2. Switch to lab mode: health must mark PACS not_applicable and booking ignores PACS completely
  await env.call('/api/admin/facility-mode', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { facility_mode: 'lab' }
  });
  const labHealth = (await env.call('/api/health', { cookie: admin })).data;
  assert.equal(labHealth.facility_mode, 'lab');
  assert.equal(labHealth.services.orthanc_pacs.applicable, false);
  assert.equal(labHealth.services.orthanc_pacs.status, 'not_applicable');

  const labStudy = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'مريض معمل',
      age: 28,
      gender: 'أنثى',
      modality: 'LAB',
      study_name: 'CBC',
      price: 120,
      paid_amount: 120
    }
  })).data;
  assert.equal(labStudy.worklist_sync_status, 'not_applicable');

  // 3. Switch to clinic mode: health also skips PACS
  await env.call('/api/admin/facility-mode', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { facility_mode: 'clinic' }
  });
  const clinicHealth = (await env.call('/api/health', { cookie: admin })).data;
  assert.equal(clinicHealth.facility_mode, 'clinic');
  assert.equal(clinicHealth.services.orthanc_pacs.applicable, false);
  assert.equal(clinicHealth.services.orthanc_pacs.status, 'not_applicable');
});

test('Phase 2.1: Reception duplicate radar returns prior visits, last study, outstanding debt, and active physio packages', { timeout: 60000 }, async (t) => {
  const env = await startTestServer(t, { RIS_SOFFICE_PATH: '/nonexistent/soffice' });
  const admin = await env.login('admin', 'testadmin');
  await env.call('/api/admin/facility-mode', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { facility_mode: 'polyclinic' }
  });

  const patient = (await env.call('/api/patients', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { full_name: 'سعيد عبد الرحمن', age: 45, gender: 'ذكر', phone: '01055556666' }
  })).data;

  await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      patient_id: patient.id,
      modality: 'CT',
      study_name: 'CT Abdomen',
      price: 600,
      paid_amount: 250,
      payment_method: 'Cash'
    }
  });

  await env.call('/api/physio/packages', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      patient_id: patient.id,
      package_name: 'باقة تأهيل الركبة',
      total_sessions: 6,
      total_amount: 900,
      paid_amount: 600,
      payment_method: 'Cash'
    }
  });

  const dup = (await env.call('/api/patients/check-duplicate?phone=01055556666', { cookie: admin })).data;
  assert.equal(dup.matches.length, 1);
  const m = dup.matches[0];
  assert.equal(m.id, patient.id);
  assert.equal(Number(m.studies_count), 1);
  assert.equal(m.last_study_name, 'CT Abdomen');
  assert.equal(m.last_study_modality, 'CT');
  assert.equal(Number(m.outstanding_debt), 650, 'Debt must sum study remaining (350) + physio remaining (300)');
  assert.equal(Number(m.active_physio_packages), 1);
  assert.equal(Number(m.active_physio_remaining_sessions), 6);
});

test('Phase 2.2: Mode-Aware Clinical Guard enforces specialty rules across radiology, lab, clinic, and physio with force_approve override', { timeout: 90000 }, async (t) => {
  const env = await startTestServer(t, { RIS_SOFFICE_PATH: '/nonexistent/soffice' });
  const admin = await env.login('admin', 'testadmin');
  await env.call('/api/admin/facility-mode', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { facility_mode: 'polyclinic' }
  });

  // 1. Radiology: missing conclusion + gender mismatch (uterus on male patient)
  const radStudy = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { full_name: 'مريض أشعة حارس', age: 35, gender: 'ذكر', modality: 'US', study_name: 'Pelvic US', price: 200, paid_amount: 200 }
  })).data;

  const radBlocked = await env.call(`/api/studies/${radStudy.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 422,
    body: { status: 'completed', report_text: '<p>The uterus appears normal in size.</p>' }
  });
  assert.equal(radBlocked.data.code, 'CLINICAL_GUARD_WARNING');
  assert.equal(radBlocked.data.can_force_approve, true);
  const radCodes = radBlocked.data.clinical_warnings.map((w) => w.code);
  assert.ok(radCodes.includes('CLINICAL_MISSING_CONCLUSION'));
  assert.ok(radCodes.includes('CLINICAL_GENDER_MISMATCH'));

  // Force approve succeeds
  const radForced = await env.call(`/api/studies/${radStudy.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { status: 'completed', report_text: '<p>The uterus appears normal in size.</p>', force_approve: true }
  });
  assert.equal(radForced.data.status, 'completed');

  // 2. Lab: empty row + critical value
  const labStudy = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { full_name: 'مريض معمل حارس', age: 29, gender: 'أنثى', modality: 'LAB', study_name: 'CBC', price: 150, paid_amount: 150 }
  })).data;

  const labBlocked = await env.call(`/api/studies/${labStudy.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 422,
    body: {
      status: 'completed',
      report_text: '<p>CBC Results</p>',
      clinical_data: {
        lab_rows: [
          { test_name: 'Hemoglobin', result: '4.5', unit: 'g/dL', normal_range: '12 - 16' },
          { test_name: 'Platelets', result: '', unit: '10^3/uL', normal_range: '150 - 450' }
        ]
      }
    }
  });
  assert.equal(labBlocked.data.code, 'CLINICAL_GUARD_WARNING');
  const labCodes = labBlocked.data.clinical_warnings.map((w) => w.code);
  assert.ok(labCodes.includes('CLINICAL_LAB_EMPTY_ROW'));
  assert.ok(labCodes.includes('CLINICAL_LAB_CRITICAL_VALUE'));

  const labForced = await env.call(`/api/studies/${labStudy.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: {
      status: 'completed',
      report_text: '<p>CBC Results</p>',
      clinical_data: {
        lab_rows: [
          { test_name: 'Hemoglobin', result: '4.5', unit: 'g/dL', normal_range: '12 - 16' },
          { test_name: 'Platelets', result: '', unit: '10^3/uL', normal_range: '150 - 450' }
        ]
      },
      force_approve: true
    }
  });
  assert.equal(labForced.data.status, 'completed');

  // 3. Clinic: missing diagnosis & prescription
  const clinicStudy = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { full_name: 'مريض عيادة حارس', age: 50, gender: 'ذكر', modality: 'CLINIC', study_name: 'كشف باطنة', price: 250, paid_amount: 250 }
  })).data;

  const clinicBlocked = await env.call(`/api/studies/${clinicStudy.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 422,
    body: { status: 'completed', report_text: '<p>Patient visited today.</p>', clinical_data: {} }
  });
  assert.equal(clinicBlocked.data.code, 'CLINICAL_GUARD_WARNING');
  assert.equal(clinicBlocked.data.clinical_warnings[0].code, 'CLINICAL_CLINIC_MISSING_DIAGNOSIS');

  const clinicOk = await env.call(`/api/studies/${clinicStudy.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: {
      status: 'completed',
      report_text: '<p>التشخيص: ارتفاع ضغط الدم البسيط</p>',
      clinical_data: { diagnosis: 'Hypertension' }
    }
  });
  assert.equal(clinicOk.data.status, 'completed');

  // 4. Physio: package with 1 remaining session triggers renewal alert on check-in & approval
  const physioPatient = (await env.call('/api/patients', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { full_name: 'مريض علاج طبيعي', age: 40, gender: 'ذكر' }
  })).data;
  const pkg = (await env.call('/api/physio/packages', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      patient_id: physioPatient.id,
      package_name: 'باقة جلستين',
      total_sessions: 2,
      total_amount: 300,
      paid_amount: 300
    }
  })).data.package;

  const checkIn1 = (await env.call(`/api/physio/packages/${pkg.id}/check-in`, {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { session_notes: 'الجلسة الأولى' }
  })).data;
  assert.equal(checkIn1.low_sessions_alert, true);

  const physioWarn = await env.call(`/api/studies/${checkIn1.study.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 422,
    body: { status: 'completed', report_text: '<p>تمت الجلسة بنجاح.</p>' }
  });
  assert.equal(physioWarn.data.clinical_warnings[0].code, 'CLINICAL_PHYSIO_RENEWAL_DUE');

  const physioApproved = await env.call(`/api/studies/${checkIn1.study.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { status: 'completed', report_text: '<p>تمت الجلسة بنجاح.</p>', force_approve: true }
  });
  assert.equal(physioApproved.data.status, 'completed');
});

test('Phase 3: GET /api/admin/smart-alerts detects completed unpaid studies, >30% uncontracted discounts, expiring physio debt, and deficit shifts', { timeout: 90000 }, async (t) => {
  const env = await startTestServer(t, { RIS_SOFFICE_PATH: '/nonexistent/soffice' });
  const admin = await env.login('admin', 'testadmin');
  await env.call('/api/admin/facility-mode', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { facility_mode: 'polyclinic' }
  });

  // Create reception user to verify RBAC (reception must get 403 on smart-alerts)
  await env.call('/api/users', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { username: 'rec_radar', full_name: 'موظف استقبال رادار', role: 'reception', password: 'recpassword1' }
  });
  const reception = await env.login('rec_radar', 'recpassword1');
  await env.call('/api/admin/smart-alerts?period=today', { cookie: reception, method: 'GET', expected: 403 });

  // 1. Completed study with unpaid balance (500 price, 200 paid -> 300 remaining)
  const unpaidStudy = (await env.call('/api/studies', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'مريض متبقي مكتمل',
      age: 38,
      gender: 'ذكر',
      modality: 'CT',
      study_name: 'CT Chest',
      price: 500,
      original_price: 500,
      discount_amount: 0,
      paid_amount: 200,
      payment_method: 'Cash'
    }
  })).data;
  await env.call(`/api/studies/${unpaidStudy.id}/report`, {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { status: 'completed', report_text: '<p>Findings: Clear.</p><p>Conclusion: Normal CT chest.</p>' }
  });

  // 2. High discount (> 30%) without contracted entity (1000 original, 400 discount = 40%)
  await env.call('/api/studies', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'مريض خصم مرتفع',
      age: 30,
      gender: 'أنثى',
      modality: 'MRI',
      study_name: 'MRI Spine',
      original_price: 1000,
      discount_amount: 400,
      price: 600,
      paid_amount: 600,
      payment_method: 'Cash'
    }
  });

  // 3. Expiring physio package (2 sessions, check in 1 -> 1 remaining) with unpaid balance (400 total, 150 paid -> 250 remaining)
  const physioPat = (await env.call('/api/patients', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: { full_name: 'مريض باقة معلقة', age: 44, gender: 'ذكر' }
  })).data;
  const pkg = (await env.call('/api/physio/packages', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      patient_id: physioPat.id,
      package_name: 'باقة عمود فقري',
      total_sessions: 2,
      total_amount: 400,
      paid_amount: 150,
      payment_method: 'Cash'
    }
  })).data.package;
  await env.call(`/api/physio/packages/${pkg.id}/check-in`, {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: { session_notes: 'الجلسة الأولى' }
  });

  // 4. Close reception's shift with a cash deficit (expected cash = 200 + 600 + 150 = 950; hand over 900 -> -50 deficit)
  const zRep = (await env.call('/api/shifts/z-report', { cookie: reception })).data;
  await env.call('/api/shifts/handover-close', {
    cookie: admin,
    method: 'POST',
    expected: 200,
    body: { shift_id: zRep.shift.id, handed_amount: 900, note: 'عجز 50 جنيه' }
  });

  const radar = (await env.call('/api/admin/smart-alerts?period=today', { cookie: admin })).data;
  assert.equal(radar.summary.completed_unpaid_count, 1);
  assert.equal(Number(radar.summary.completed_unpaid_total), 300);
  assert.equal(radar.summary.high_discount_count, 1);
  assert.equal(radar.summary.expiring_physio_debt_count, 1);
  assert.equal(radar.summary.deficit_shifts_count, 1);
  assert.equal(Number(radar.summary.deficit_shifts_total), -50);
  assert.equal(radar.total_alerts, 4);
});
