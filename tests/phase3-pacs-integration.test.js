'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { JSDOM } = require('jsdom');
const { startTestServer } = require('./helpers/server');
const { runPageScripts } = require('./helpers/page');
const fetch = require('./helpers/fetch');

async function startMockOrthanc(t, { user = 'orthanc', pass = 'orthanc-secret', mode = 'worklists_rest' } = {}) {
  const receivedWorklists = [];
  const orthancStudies = new Map();
  const expectedAuth = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

  const server = http.createServer((req, res) => {
    if (req.headers.authorization !== expectedAuth) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'POST' && req.url === '/worklists/create') {
        if (mode === 'fallback_create_dicom') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not found' }));
          return;
        }
        const parsed = JSON.parse(raw || '{}');
        receivedWorklists.push({ endpoint: '/worklists/create', payload: parsed });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ID: `mwl-${receivedWorklists.length}` }));
        return;
      }

      if (req.method === 'POST' && req.url === '/tools/create-dicom') {
        const parsed = JSON.parse(raw || '{}');
        receivedWorklists.push({ endpoint: '/tools/create-dicom', payload: parsed });
        res.writeHead(200, { 'Content-Type': 'application/dicom' });
        res.end(Buffer.from('DICM_MOCK_WL_BINARY'));
        return;
      }

      if (req.method === 'GET' && req.url.startsWith('/studies/')) {
        const id = decodeURIComponent(req.url.slice('/studies/'.length));
        const item = orthancStudies.get(id);
        if (!item) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end('{}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(item));
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    receivedWorklists,
    orthancStudies
  };
}

test('Phase 3: registering CT, MRI, X-Ray, US automatically pushes DICOM MWL to Orthanc, webhook links StudyInstanceUID & marks Images Ready, and View Images opens OHIF', { timeout: 60000 }, async t => {
  const mwlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ris-mwl-test-'));
  t.after(() => fs.rmSync(mwlDir, { recursive: true, force: true, maxRetries: 5 }));

  const orthanc = await startMockOrthanc(t, { mode: 'worklists_rest' });
  const webhookSecret = 'super-secret-orthanc-hook-key';

  const { base, call, login } = await startTestServer(t, {
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'orthanc',
    ORTHANC_PASS: 'orthanc-secret',
    ORTHANC_MWL_DIR: mwlDir,
    ORTHANC_WEBHOOK_SECRET: webhookSecret,
    PACS_VIEWER_TYPE: 'ohif',
    OHIF_VIEWER_URL: 'http://127.0.0.1:8042/ohif/viewer'
  });

  const admin = await login('admin', 'testadmin');
  await call('/api/users', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { username: 'rec_pacs', role: 'reception', full_name: 'موظف استقبال', password: 'recpassword123' }
  });
  await call('/api/users', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { username: 'doc_pacs', role: 'doctor', full_name: 'د. طارق أشعة', password: 'docpassword123' }
  });
  const rec = await login('rec_pacs', 'recpassword123');
  const doc = await login('doc_pacs', 'docpassword123');

  // Register 4 studies across CT, MRI, X-Ray, US from reception
  const modalities = [
    ['CT', 'CT Chest', 'CT'],
    ['MRI', 'MRI Brain', 'MR'],
    ['X-Ray', 'Chest X-Ray PA', 'CR'],
    ['US', 'Abdominal Ultrasound', 'US']
  ];
  const createdStudies = [];
  for (const [modality, study_name] of modalities) {
    const st = (await call('/api/studies', {
      cookie: rec,
      method: 'POST',
      expected: 201,
      body: {
        full_name: `مريض ${modality}`,
        age: 45,
        gender: 'ذكر',
        modality,
        study_name,
        price: 300,
        paid_amount: 300
      }
    })).data;
    assert.equal(st.pacs_status, 'mwl_pushed');
    assert.match(st.study_instance_uid, /^2\.25\.\d+$/);
    createdStudies.push(st);
  }

  assert.equal(orthanc.receivedWorklists.length, 4, 'All 4 modalities automatically pushed to Orthanc MWL');
  modalities.forEach(([, , expectedDicomMod], idx) => {
    const pushed = orthanc.receivedWorklists[idx].payload;
    assert.equal(pushed.Modality, expectedDicomMod);
    assert.equal(pushed.AccessionNumber, createdStudies[idx].accession_number);
    assert.equal(pushed.Tags.ScheduledProcedureStepSequence[0].Modality, expectedDicomMod);
  });

  // Verify webhook rejects invalid/missing secret
  const unauthHook = await fetch(`${base}/api/pacs/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Pacs-Secret': 'wrong-secret' },
    body: JSON.stringify({
      AccessionNumber: createdStudies[0].accession_number,
      StudyInstanceUID: '1.2.840.113619.2.55.3.604688433.101'
    })
  });
  assert.equal(unauthHook.status, 401);

  // Verify webhook rejects malformed StudyInstanceUID
  const badUidHook = await fetch(`${base}/api/pacs/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Pacs-Secret': webhookSecret },
    body: JSON.stringify({
      AccessionNumber: createdStudies[0].accession_number,
      StudyInstanceUID: 'not-a-valid-dicom-uid;alert(1)'
    })
  });
  assert.equal(badUidHook.status, 400);

  // 1. Direct Orthanc webhook payload linking scanner StudyInstanceUID -> CT study
  const ctScannerUid = '1.2.840.113619.2.55.3.604688433.20261206.1';
  const ctHookRes = await fetch(`${base}/api/pacs/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Pacs-Secret': webhookSecret },
    body: JSON.stringify({
      OrthancStudyId: 'orthanc-uuid-ct-01',
      AccessionNumber: createdStudies[0].accession_number,
      StudyInstanceUID: ctScannerUid
    })
  });
  assert.equal(ctHookRes.status, 200);
  const ctHookBody = await ctHookRes.json();
  assert.equal(ctHookBody.pacs_status, 'Images Ready');
  assert.equal(ctHookBody.status, 'ready_for_review');
  assert.equal(ctHookBody.study_instance_uid, ctScannerUid);
  assert.equal(
    ctHookBody.pacs_viewer_url,
    `http://127.0.0.1:8042/ohif/viewer?StudyInstanceUIDs=${encodeURIComponent(ctScannerUid)}`
  );

  // 2. Minimal Orthanc OnStableStudy callback with ONLY OrthancStudyId (auto-fetched from Orthanc REST API!)
  const mriScannerUid = '1.2.840.113619.2.55.3.604688433.20261206.2';
  orthanc.orthancStudies.set('orthanc-uuid-mri-02', {
    ID: 'orthanc-uuid-mri-02',
    MainDicomTags: {
      AccessionNumber: createdStudies[1].accession_number,
      StudyInstanceUID: mriScannerUid
    },
    PatientMainDicomTags: {
      PatientID: createdStudies[1].patient_code
    }
  });
  const mriHookRes = await fetch(`${base}/api/pacs/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${webhookSecret}` },
    body: JSON.stringify({ ID: 'orthanc-uuid-mri-02' })
  });
  assert.equal(mriHookRes.status, 200);
  const mriHookBody = await mriHookRes.json();
  assert.equal(mriHookBody.study_id, createdStudies[1].id);
  assert.equal(mriHookBody.pacs_status, 'Images Ready');
  assert.equal(mriHookBody.study_instance_uid, mriScannerUid);

  // 3. Verify Doctor UI "View Images" button next to "Write Report" opens OHIF viewer on patient's study
  const html = fs.readFileSync(path.resolve(__dirname, '../public/doctor.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: 'http://192.168.1.50:3000/doctor.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const w = dom.window;
  let openedUrl = null;
  w.FormData = FormData;
  w.AbortController = AbortController;
  w.AbortSignal = AbortSignal;
  w.fetch = (url, options = {}) => {
    const target = new URL(url, base);
    return fetch(target, {
      ...options,
      headers: { ...(options.headers || {}), cookie: doc, origin: base }
    });
  };
  w.EventSource = class { addEventListener() {} close() {} };
  w.open = (url) => { openedUrl = url; return null; };

  try {
    runPageScripts(w, html);
    const ctId = createdStudies[0].id;
    for (let i = 0; i < 200 && !w.document.querySelector(`[data-study-id="${ctId}"]`); i++) {
      await new Promise(r => setTimeout(r, 25));
    }
    w.document.querySelector(`[data-study-id="${ctId}"]`).click();
    w.document.querySelector('[data-editor="system"]')?.click();

    const viewImagesBtn = w.document.getElementById('viewPacsImagesBtn');
    const writeReportBtn = w.document.getElementById('writeReportWordBtn');
    assert.ok(viewImagesBtn && writeReportBtn, 'Both View Images and Write Report buttons exist');
    assert.equal(viewImagesBtn.parentElement, writeReportBtn.parentElement, 'View Images sits right next to Write Report');
    assert.equal(viewImagesBtn.disabled, false);
    assert.match(viewImagesBtn.textContent, /صور PACS جاهزة/);

    viewImagesBtn.click();
    // Notice 127.0.0.1 was smartly rewritten to the LAN workstation's RIS server host 192.168.1.50!
    assert.equal(
      openedUrl,
      `http://192.168.1.50:8042/ohif/viewer?StudyInstanceUIDs=${encodeURIComponent(ctScannerUid)}`
    );
  } finally {
    w.close();
  }
});

test('Phase 3: fallback /tools/create-dicom writes binary .wl file and Stone Web Viewer mode resolves ?study=<UID>', { timeout: 60000 }, async t => {
  const mwlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ris-mwl-wl-'));
  t.after(() => fs.rmSync(mwlDir, { recursive: true, force: true, maxRetries: 5 }));

  const orthanc = await startMockOrthanc(t, { mode: 'fallback_create_dicom' });
  const { call, login } = await startTestServer(t, {
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'orthanc',
    ORTHANC_PASS: 'orthanc-secret',
    ORTHANC_MWL_DIR: mwlDir,
    PACS_VIEWER_TYPE: 'stone'
  });

  const admin = await login('admin', 'testadmin');
  const st = (await call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: { full_name: 'مريض ستون فيور', modality: 'CT', study_name: 'CT Abdomen', price: 0, paid_amount: 0 }
  })).data;

  assert.equal(st.pacs_status, 'mwl_pushed');
  assert.equal(orthanc.receivedWorklists[0].endpoint, '/tools/create-dicom');
  const wlFiles = fs.readdirSync(mwlDir).filter(f => f.endsWith('.wl'));
  assert.equal(wlFiles.length, 1);
  assert.equal(fs.readFileSync(path.join(mwlDir, wlFiles[0])).toString('utf8'), 'DICM_MOCK_WL_BINARY');
  assert.equal(st.pacs_viewer_type, 'stone');
  assert.match(st.pacs_viewer_url, /\/stone-webviewer\/index\.html\?study=2\.25\./);
});

test('Phase 3 Interoperability: Arabic-to-Latin DICOM PN transliteration & Part 10 binary .wl encoder with automatic cleanup', async (t) => {
  const {
    formatDicomPatientName,
    buildDicomWorklistBinary,
    studyInstanceUidFor
  } = require('../lib/worklist-format');

  // 1. Arabic-to-Latin DICOM PN transliteration
  assert.equal(formatDicomPatientName('محمد أحمد علي'), 'ALI^MOHAMED AHMED');
  assert.equal(formatDicomPatientName('DOE^JOHN'), 'DOE^JOHN');
  assert.equal(formatDicomPatientName('John Smith'), 'SMITH^JOHN');

  // 2. Binary DICOM Part 10 (.wl) verification
  const mockStudy = {
    id: 42,
    accession_number: 'ACC-20261215-042',
    patient_code: '1042',
    full_name: 'محمد أحمد علي',
    age: 35,
    gender: 'ذكر',
    modality: 'CT',
    study_name: 'CT Brain without Contrast',
    referring_doctor: 'خالد حسن',
    status: 'waiting',
    created_at: '2026-12-15 10:30:00'
  };
  const wlBuf = buildDicomWorklistBinary(mockStudy, { center_name_en: 'Al Amal Center' });
  assert.ok(Buffer.isBuffer(wlBuf) && wlBuf.length > 200);
  // 128 zero bytes preamble + 'DICM' magic
  assert.ok(wlBuf.subarray(0, 128).every((b) => b === 0), 'Preamble must be 128 zero bytes');
  assert.equal(wlBuf.subarray(128, 132).toString('ascii'), 'DICM', 'Must start with DICM magic at offset 128');
  const asciiView = wlBuf.toString('latin1');
  assert.ok(asciiView.includes('1.2.840.10008.1.2.1'), 'Explicit VR Little Endian Transfer Syntax UID');
  assert.ok(asciiView.includes('ISO_IR 100'), 'Specific Character Set ISO_IR 100');
  assert.ok(asciiView.includes('ALI^MOHAMED AHMED'), 'Transliterated PatientName in DICOM PN format');
  assert.ok(asciiView.includes('ACC-20261215-042'), 'AccessionNumber tag present');
  assert.ok(asciiView.includes(studyInstanceUidFor(mockStudy)), 'StudyInstanceUID tag present');
  assert.ok(asciiView.includes('CT_AET'), 'Scheduled Station AE Title present inside (0040,0100)');

  // 3. End-to-end MWL directory .wl creation on booking & automatic cleanup on cancel
  const mwlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ris-wl-bin-'));
  t.after(() => fs.rmSync(mwlDir, { recursive: true, force: true }));
  const env = await startTestServer(t, {
    ORTHANC_URL: '',
    ORTHANC_MWL_DIR: mwlDir,
    RIS_SOFFICE_PATH: '/nonexistent/soffice'
  });
  const admin = await env.login('admin', 'testadmin');
  const created = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'محمد أحمد علي',
      age: 35,
      gender: 'ذكر',
      modality: 'X-Ray',
      study_name: 'Chest X-Ray',
      price: 150,
      paid_amount: 150
    }
  })).data;

  const expectedWl = path.join(mwlDir, `${created.accession_number.replace(/[^a-zA-Z0-9_-]/g, '_')}.wl`);
  assert.equal(fs.existsSync(expectedWl), true, 'Binary .wl file must be written in MWL directory');
  const diskBytes = fs.readFileSync(expectedWl);
  assert.equal(diskBytes.subarray(128, 132).toString('ascii'), 'DICM');

  // Cancel study -> .wl file must be automatically deleted
  await env.call(`/api/studies/${created.id}/cancel`, {
    cookie: admin,
    method: 'POST',
    expected: 200,
    body: { reason: 'تأجيل الفحص', refund_amount: 150 }
  });
  assert.equal(fs.existsSync(expectedWl), false, '.wl file must be cleaned up when study is cancelled');
});

test('Phase 3 Interoperability: smart webhook PatientID+Modality matching, unmatched PACS queue, manual link-pacs & setup-bundle', async (t) => {
  const env = await startTestServer(t, {
    ORTHANC_WEBHOOK_SECRET: 'super-pacs-secret-99',
    RIS_SOFFICE_PATH: '/nonexistent/soffice'
  });
  const admin = await env.login('admin', 'testadmin');

  // 1. Create an X-Ray study (mapped to DICOM CR)
  const xrayStudy = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'فاطمة محمود',
      age: 32,
      gender: 'أنثى',
      modality: 'X-Ray',
      study_name: 'Chest PA',
      price: 180,
      paid_amount: 180
    }
  })).data;

  // Webhook arrives WITHOUT AccessionNumber or matching UID (technician typed PatientID manually on CR device)
  const fallbackMatch = (await env.call('/api/pacs/webhook', {
    method: 'POST',
    expected: 200,
    headers: { 'X-Pacs-Secret': 'super-pacs-secret-99' },
    body: {
      OrthancStudyId: 'orthanc-manual-1',
      StudyInstanceUID: '1.2.826.0.1.3680043.8.498.5555551',
      PatientID: xrayStudy.patient_code,
      Modality: 'CR'
    }
  })).data;
  assert.equal(fallbackMatch.matched, true);
  assert.equal(fallbackMatch.study_id, xrayStudy.id);
  assert.equal(fallbackMatch.match_strategy, 'patient_id_and_modality_today');

  // 2. Unmatched study webhook -> stored in unmatched_pacs_studies (202) -> manually linked via link-pacs
  const secondStudy = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'طارق سالم',
      age: 48,
      gender: 'ذكر',
      modality: 'MRI',
      study_name: 'MRI Knee',
      price: 900,
      paid_amount: 900
    }
  })).data;

  const unmatchedRes = (await env.call('/api/pacs/webhook', {
    method: 'POST',
    expected: 202,
    headers: { 'X-Pacs-Secret': 'super-pacs-secret-99' },
    body: {
      OrthancStudyId: 'orthanc-orphan-9',
      StudyInstanceUID: '1.2.826.0.1.3680043.8.498.9999999',
      PatientID: 'UNKNOWN-999',
      PatientName: 'SALEM^TAREK',
      Modality: 'MR',
      StudyDescription: 'MRI Right Knee'
    }
  })).data;
  assert.equal(unmatchedRes.matched, false);
  assert.ok(unmatchedRes.unmatched_id > 0);

  const listUnmatched = (await env.call('/api/pacs/unmatched', { cookie: admin })).data;
  assert.equal(listUnmatched.unmatched.length, 1);
  assert.equal(listUnmatched.unmatched[0].id, unmatchedRes.unmatched_id);

  const manualLink = (await env.call(`/api/studies/${secondStudy.id}/link-pacs`, {
    cookie: admin,
    method: 'POST',
    expected: 200,
    body: { unmatched_id: unmatchedRes.unmatched_id }
  })).data;
  assert.equal(manualLink.ok, true);
  assert.equal(manualLink.study.pacs_status, 'Images Ready');
  assert.equal(manualLink.study.study_instance_uid, '1.2.826.0.1.3680043.8.498.9999999');

  const listAfterLink = (await env.call('/api/pacs/unmatched', { cookie: admin })).data;
  assert.equal(listAfterLink.unmatched.length, 0);

  // 3. GET /api/admin/pacs/setup-bundle (JSON preview + binary ZIP)
  const bundleJson = (await env.call('/api/admin/pacs/setup-bundle?format=json', { cookie: admin })).data;
  assert.equal(bundleJson.ok, true);
  assert.ok(bundleJson.files['orthanc-webhook.lua'].includes('function OnStableStudy'));
  assert.ok(bundleJson.files['orthanc-webhook.lua'].includes('/api/pacs/webhook'));
  const snippet = JSON.parse(bundleJson.files['orthanc-worklist-snippet.json']);
  assert.equal(snippet.Worklists.Enable, true);

  const zipResp = await fetch(`${env.base}/api/admin/pacs/setup-bundle`, {
    headers: { cookie: admin }
  });
  assert.equal(zipResp.status, 200);
  const zipBuf = Buffer.from(await zipResp.arrayBuffer());
  assert.equal(zipBuf.subarray(0, 2).toString('ascii'), 'PK', 'ZIP download must start with PK header');
});

test('3-Layer Arabic-to-English Name Engine: expanded dictionary, self-learning overrides & priority in DICOM .wl and Word context', { timeout: 60000 }, async (t) => {
  const { formatDisplayEnglishName, formatDicomPatientName } = require('../lib/worklist-format');

  // 1. Expanded Egyptian & compound names dictionary
  assert.equal(formatDisplayEnglishName('كريم عبد الرحمن محمود'), 'Karim Abdelrahman Mahmoud');
  assert.equal(formatDisplayEnglishName('فاطمة عبد الله الشناوي'), 'Fatma Abdallah Elshenawy');
  assert.equal(formatDicomPatientName('كريم عبد الرحمن محمود'), 'MAHMOUD^KARIM ABDELRAHMAN');

  // 2. End-to-end self-learning overrides + priority in DICOM .wl and Word context
  const mwlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ris-wl-en-'));
  t.after(() => fs.rmSync(mwlDir, { recursive: true, force: true }));
  const env = await startTestServer(t, {
    ORTHANC_URL: '',
    ORTHANC_MWL_DIR: mwlDir,
    RIS_SOFFICE_PATH: '/nonexistent/soffice'
  });
  const admin = await env.login('admin', 'testadmin');

  // Preview endpoint before learning
  const previewBefore = (await env.call(`/api/patients/transliterate?name=${encodeURIComponent('يوسف الشاذلي')}`, { cookie: admin })).data;
  assert.equal(previewBefore.english_name, 'Youssef Elshazly');
  assert.equal(previewBefore.dicom_name, 'ELSHAZLY^YOUSSEF');

  // Reception manually corrects "يوسف" -> "Yousef" and "الشاذلي" -> "Al-Shazly" when registering patient + study
  const study1 = (await env.call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'يوسف الشاذلي',
      english_name: 'Yousef Al-Shazly',
      age: 34,
      gender: 'ذكر',
      modality: 'CT',
      study_name: 'CT Brain',
      price: 400,
      paid_amount: 400
    }
  })).data;
  assert.equal(study1.english_name, 'Yousef Al-Shazly');

  // Verify binary .wl file prioritizes saved patient.english_name ("AL-SHAZLY^YOUSEF")
  const wlPath = path.join(mwlDir, `${study1.accession_number.replace(/[^a-zA-Z0-9_-]/g, '_')}.wl`);
  assert.equal(fs.existsSync(wlPath), true);
  const wlAscii = fs.readFileSync(wlPath).toString('latin1');
  assert.ok(wlAscii.includes('AL-SHAZLY^YOUSEF'), 'Binary .wl must use saved english_name override');

  // Verify Word context exposes saved english_name
  const wordCtx = (await env.call(`/api/word-addin/studies/${study1.id}/context`, { cookie: admin })).data;
  assert.equal(wordCtx.study.english_name, 'Yousef Al-Shazly');

  // Verify self-learning: a NEW patient with the token "يوسف" automatically receives the learned "Yousef"
  const previewAfter = (await env.call(`/api/patients/transliterate?name=${encodeURIComponent('يوسف محمد')}`, { cookie: admin })).data;
  assert.equal(previewAfter.english_name, 'Yousef Mohamed');
});
