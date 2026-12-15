'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('./helpers/server');

test('1. Full Lifecycle E2E: patient -> partial booking -> doctor report -> debt collection -> Z-Report handover', { timeout: 90000 }, async (t) => {
  const env = await startTestServer(t, { RIS_SOFFICE_PATH: '/nonexistent/soffice' });
  const admin = await env.login('admin', 'testadmin');

  // Create reception & doctor accounts
  await env.call('/api/users', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { username: 'rec_e2e', full_name: 'موظف استقبال E2E', role: 'reception', password: 'recpassword1' }
  });
  const docRes = await env.call('/api/users', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { username: 'doc_e2e', full_name: 'د. أشعة E2E', role: 'doctor', password: 'docpassword1' }
  });
  const doctorId = docRes.data.id;

  const reception = await env.login('rec_e2e', 'recpassword1');
  const doctor = await env.login('doc_e2e', 'docpassword1');

  // Step 1: Register patient
  const patient = (await env.call('/api/patients', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'أحمد محمود السعيد',
      age: 42,
      gender: 'ذكر',
      phone: '01012345678',
      referring_doctor: 'د. خالد عبد الله'
    }
  })).data;
  assert.ok(patient.id > 0);
  assert.ok(patient.patient_code);

  // Step 2: Book study with partial decimal payment (550.50 total, 200.25 paid, 350.25 remaining)
  const study = (await env.call('/api/studies', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      patient_id: patient.id,
      modality: 'CT',
      study_name: 'CT Chest without Contrast',
      price: 550.5,
      original_price: 550.5,
      discount_amount: 0,
      paid_amount: 200.25,
      payment_method: 'Cash',
      assigned_doctor_id: doctorId,
      performing_provider_id: doctorId
    }
  })).data;
  assert.equal(Number(study.price), 550.5);
  assert.equal(Number(study.paid_amount), 200.25);
  assert.equal(Number(study.remaining_amount), 350.25);

  // Step 3: Send to doctor -> Doctor drafts & approves report
  await env.call(`/api/studies/${study.id}/send-to-doctor`, {
    cookie: reception,
    method: 'POST',
    expected: 200,
    body: { assigned_doctor_id: doctorId }
  });

  await env.call(`/api/studies/${study.id}/report`, {
    cookie: doctor,
    method: 'PUT',
    expected: 200,
    body: {
      status: 'in_progress',
      report_text: '<p>Draft: Clear lung fields.</p>'
    }
  });

  const approved = (await env.call(`/api/studies/${study.id}/report`, {
    cookie: doctor,
    method: 'PUT',
    expected: 200,
    body: {
      status: 'completed',
      report_text: '<p><strong>Findings:</strong> Normal CT chest. No pleural effusion.</p><p><strong>Conclusion:</strong> Normal study.</p>'
    }
  })).data;
  assert.equal(approved.status, 'completed');

  // Step 4: Reception collects remaining 350.25 Cash
  const collectRes = (await env.call('/api/debts/collect', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      study_id: study.id,
      amount: 350.25,
      payment_method: 'Cash',
      notes: 'تحصيل المتبقي عند الاستلام'
    }
  })).data;
  assert.ok(collectRes.receipt);

  const studyAfterCollect = (await env.call(`/api/studies/${study.id}`, { cookie: reception })).data;
  assert.equal(Number(studyAfterCollect.paid_amount), 550.5);
  assert.equal(Number(studyAfterCollect.remaining_amount), 0);

  // Record a petty-cash daily expense of 50.50 during the same shift
  await env.call('/api/daily-expenses', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      title: 'أدوات مكتبية وورق طباعة',
      amount: 50.5,
      category: 'أفلام وورق'
    }
  });

  // Step 5: Verify Z-Report arithmetic precision (200.25 initial + 350.25 debt = 550.50 gross cash - 50.50 petty cash = 500.00 net drawer)
  const zReport = (await env.call('/api/shifts/z-report', { cookie: reception })).data;
  assert.ok(zReport.shift && zReport.shift.id, 'Open shift must exist for reception user');
  assert.equal(Number(zReport.cash_breakdown.cash_initial), 200.25, 'Initial cash must equal 200.25');
  assert.equal(Number(zReport.cash_breakdown.cash_debt_installments), 350.25, 'Debt installment cash must equal 350.25');
  assert.equal(Number(zReport.cash_breakdown.gross_cash), 550.5, 'Gross cash must equal 200.25 + 350.25');
  assert.equal(Number(zReport.petty_cash_total), 50.5, 'Petty cash total must match daily expense');
  assert.equal(Number(zReport.net_drawer_cash), 500, 'Net drawer cash must equal 550.50 - 50.50');

  // Close shift as admin (bypasses manager PIN) and assert zero discrepancy
  const closed = (await env.call('/api/shifts/handover-close', {
    cookie: admin,
    method: 'POST',
    expected: 200,
    body: {
      shift_id: zReport.shift.id,
      handed_amount: 500,
      note: 'تقفيل مطابق 100%'
    }
  })).data;
  assert.ok(closed.shift && closed.shift.closed_at, 'Shift must be marked closed');
  assert.equal(Number(closed.shift.difference), 0, 'Drawer handover difference must be 0');
});

test('2. SQLite Concurrency Stress: 15 simultaneous patient + study registrations succeed without SQLITE_BUSY or duplicate codes', { timeout: 90000 }, async (t) => {
  const env = await startTestServer(t, { RIS_SOFFICE_PATH: '/nonexistent/soffice' });
  const admin = await env.login('admin', 'testadmin');

  const count = 15;
  const tasks = Array.from({ length: count }, (_, idx) => (async () => {
    const pRes = await env.call('/api/patients', {
      cookie: admin,
      method: 'POST',
      expected: 201,
      body: {
        full_name: `مريض تزامن ${idx + 1}`,
        age: 20 + idx,
        gender: idx % 2 === 0 ? 'ذكر' : 'أنثى',
        phone: `010900000${String(idx).padStart(2, '0')}`
      }
    });
    const sRes = await env.call('/api/studies', {
      cookie: admin,
      method: 'POST',
      expected: 201,
      body: {
        patient_id: pRes.data.id,
        modality: 'X-Ray',
        study_name: `Chest X-Ray #${idx + 1}`,
        price: 150,
        paid_amount: 150,
        payment_method: 'Cash'
      }
    });
    return { patient: pRes.data, study: sRes.data };
  })());

  const results = await Promise.all(tasks);
  assert.equal(results.length, count);

  const patientCodes = new Set(results.map((r) => r.patient.patient_code));
  const accessions = new Set(results.map((r) => r.study.accession_number));
  assert.equal(patientCodes.size, count, `All ${count} patient_code values must be unique`);
  assert.equal(accessions.size, count, `All ${count} accession_number values must be unique`);
});

test('3. Authorization & Receipt Lock Bypass: reception cannot edit/delete locked receipt or access admin/PACS routes', { timeout: 90000 }, async (t) => {
  const env = await startTestServer(t, { RIS_SOFFICE_PATH: '/nonexistent/soffice' });
  const admin = await env.login('admin', 'testadmin');

  await env.call('/api/users', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { username: 'rec_sec', full_name: 'موظف استقبال أمن', role: 'reception', password: 'recpassword1' }
  });
  const reception = await env.login('rec_sec', 'recpassword1');

  // Enable receipt lock toggle explicitly
  await env.call('/api/admin/feature-toggles', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { lock_after_receipt_print: true }
  });

  // Create study and mark receipt printed
  const study = (await env.call('/api/studies', {
    cookie: reception,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'مريض اختبار القفل',
      age: 33,
      gender: 'ذكر',
      modality: 'US',
      study_name: 'Pelvi-Abdominal US',
      price: 300,
      paid_amount: 300,
      payment_method: 'Cash'
    }
  })).data;

  const lockRes = (await env.call(`/api/studies/${study.id}/receipt-printed`, {
    cookie: reception,
    method: 'POST',
    expected: 200,
    body: { scope: 'visit' }
  })).data;
  assert.equal(lockRes.receipt_locked, true);

  // Attempt 1: Reception tries to alter price after receipt lock -> 403 RECEIPT_LOCKED
  const editBlocked = await env.call(`/api/studies/${study.id}/edit-details`, {
    cookie: reception,
    method: 'PUT',
    expected: 403,
    body: {
      price: 50,
      original_price: 50,
      discount_amount: 0,
      expected_price: 300,
      expected_paid_amount: 300
    }
  });
  assert.equal(editBlocked.data.code, 'RECEIPT_LOCKED');

  // Attempt 2: Reception tries to delete locked study -> 403 RECEIPT_LOCKED
  const deleteBlocked = await env.call(`/api/studies/${study.id}`, {
    cookie: reception,
    method: 'DELETE',
    expected: 403
  });
  assert.equal(deleteBlocked.data.code, 'RECEIPT_LOCKED');

  // Attempt 3: Reception tries to access admin-only & PACS settings endpoints -> 403
  await env.call('/api/admin/system/overview', { cookie: reception, method: 'GET', expected: 403 });
  await env.call('/api/admin/facility-mode', {
    cookie: reception,
    method: 'PUT',
    expected: 403,
    body: { facility_mode: 'lab' }
  });
  await env.call('/api/admin/pacs/config', {
    cookie: reception,
    method: 'PUT',
    expected: 403,
    body: { pacs_orthanc_url: 'http://127.0.0.1:8042' }
  });
  await env.call('/api/admin/finance-period?period=today', { cookie: reception, method: 'GET', expected: 403 });
  await env.call('/api/users', { cookie: reception, method: 'GET', expected: 403 });

  // Attempt 4: Unauthenticated requests to protected routes -> 401
  await env.call('/api/patients', { method: 'GET', expected: 401 });
  await env.call('/api/studies', { method: 'GET', expected: 401 });
  await env.call('/api/stats', { method: 'GET', expected: 401 });
  await env.call('/api/shifts/z-report', { method: 'GET', expected: 401 });
});
