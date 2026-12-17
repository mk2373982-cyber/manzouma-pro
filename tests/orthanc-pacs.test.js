'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startTestServer } = require('./helpers/server');

function startMockOrthancServer(t, { expectedAuth = 'Basic ' + Buffer.from('orthanc:secret123').toString('base64') } = {}) {
  const findQueries = [];
  let studies = [];

  const server = http.createServer((req, res) => {
    if (expectedAuth && req.headers.authorization !== expectedAuth) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    if (req.method === 'GET' && req.url === '/system') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        Name: 'Mock-Orthanc-PACS',
        Version: '1.12.4',
        DicomAet: 'ORTHANC'
      }));
      return;
    }

    if (req.method === 'POST' && req.url === '/tools/find') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        findQueries.push(body);
        const q = body.Query || {};
        const matched = studies.filter((item) => {
          const main = item.MainDicomTags || {};
          const pat = item.PatientMainDicomTags || {};
          if (q.AccessionNumber) return main.AccessionNumber === q.AccessionNumber;
          if (q.PatientID) return pat.PatientID === q.PatientID;
          if (q.PatientName) return String(pat.PatientName || '').toLowerCase().includes(q.PatientName.replace(/\*/g, '').toLowerCase());
          return false;
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(matched));
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  t.after(() => new Promise((resolve) => server.close(() => resolve())));

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        findQueries,
        setStudies: (next) => { studies = next; }
      });
    });
  });
}

test('Orthanc PACS & MWL module: testConnection, MWL .wl creation/cleanup, DICOM find/link, viewer URL, and radiology-only isolation', { timeout: 60000 }, async (t) => {
  const mockOrthanc = await startMockOrthancServer(t);
  const mwlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medcore-mwl-test-'));
  t.after(() => { try { fs.rmSync(mwlDir, { recursive: true, force: true }); } catch (_) { /* ignore */ } });

  const { call, login } = await startTestServer(t);
  const admin = await login('admin', 'testadmin');

  // Ensure radiology mode
  await call('/api/admin/facility-mode', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { facility_mode: 'radiology' }
  });

  // 1. Default disabled feature flags -> status reports disabled, dicom-studies returns 403
  const initialStatus = (await call('/api/orthanc/status', { cookie: admin, expected: 200 })).data;
  assert.equal(initialStatus.orthanc_enabled, false);
  assert.equal(initialStatus.mwl_enabled, false);

  const study0 = (await call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'أحمد حسن',
      english_name: 'Ahmed Hassan',
      age: 40,
      gender: 'ذكر',
      modality: 'CT',
      study_name: 'CT Chest',
      price: 500,
      paid_amount: 500
    }
  })).data;

  const disabledFind = await call(`/api/studies/${study0.id}/dicom-studies`, { cookie: admin, expected: 403 });
  assert.equal(disabledFind.data.code, 'ORTHANC_DISABLED');

  // 2. Enable Orthanc + MWL via admin PACS config
  await call('/api/admin/pacs/config', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: {
      orthanc_enabled: true,
      orthanc_base_url: mockOrthanc.baseUrl,
      orthanc_username: 'orthanc',
      orthanc_password: 'secret123',
      orthanc_viewer_url_template: '/stone-webviewer/index.html?study={studyUid}',
      mwl_enabled: true,
      mwl_worklist_dir: mwlDir,
      dicom_default_aet: 'ORTHANC'
    }
  });

  // 3. Test connection against mock Orthanc
  const testRes = (await call('/api/orthanc/test', { cookie: admin, method: 'POST', expected: 200, body: {} })).data;
  assert.equal(testRes.connected, true);
  assert.equal(testRes.version, '1.12.4');
  assert.equal(testRes.dicom_aet, 'ORTHANC');

  // 4. Registering a CT study automatically enqueues a binary DICOM Part 10 .wl file
  const study = (await call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'محمد أحمد علي',
      english_name: 'Mohamed Ahmed Ali',
      age: 32,
      gender: 'ذكر',
      modality: 'CT',
      study_name: 'CT Brain Non-Contrast',
      price: 600,
      paid_amount: 600
    }
  })).data;

  const expectedWlPath = path.join(mwlDir, `${study.accession_number.replace(/[^a-zA-Z0-9_-]/g, '_')}.wl`);
  assert.ok(fs.existsSync(expectedWlPath), 'Expected .wl file to be generated automatically on study creation');
  const wlBytes = fs.readFileSync(expectedWlPath);
  assert.equal(wlBytes.subarray(128, 132).toString('ascii'), 'DICM', 'Worklist file must be valid DICOM Part 10');
  assert.ok(wlBytes.toString('latin1').includes('ALI^MOHAMED AHMED'), 'Worklist must contain English DICOM PatientName');

  // 5. Find matching study on mock Orthanc and build viewer URL
  const mockUid = '1.2.826.0.1.3680043.8.498.9999991';
  mockOrthanc.setStudies([
    {
      ID: 'orthanc-study-abc123',
      MainDicomTags: {
        StudyInstanceUID: mockUid,
        AccessionNumber: study.accession_number,
        StudyDate: '20261217',
        StudyDescription: 'CT Brain Non-Contrast',
        ModalitiesInStudy: 'CT'
      },
      PatientMainDicomTags: {
        PatientID: study.patient_code,
        PatientName: 'ALI^MOHAMED AHMED'
      },
      Series: ['s1', 's2']
    }
  ]);

  const found = (await call(`/api/studies/${study.id}/dicom-studies`, { cookie: admin, expected: 200 })).data;
  assert.equal(found.offline, false);
  assert.equal(found.studies.length, 1);
  assert.equal(found.studies[0].orthanc_study_id, 'orthanc-study-abc123');
  assert.equal(
    found.studies[0].viewer_url,
    `${mockOrthanc.baseUrl}/stone-webviewer/index.html?study=${encodeURIComponent(mockUid)}`
  );

  // 6. Link DICOM study -> saves IDs in DB & automatically removes .wl file
  const linked = (await call(`/api/studies/${study.id}/dicom-link`, {
    cookie: admin,
    method: 'POST',
    expected: 200,
    body: {
      orthanc_study_id: 'orthanc-study-abc123',
      dicom_study_instance_uid: mockUid
    }
  })).data;
  assert.equal(linked.ok, true);
  assert.equal(linked.study.orthanc_study_id, 'orthanc-study-abc123');
  assert.equal(linked.study.dicom_study_instance_uid, mockUid);
  assert.equal(linked.viewer_url, `${mockOrthanc.baseUrl}/stone-webviewer/index.html?study=${encodeURIComponent(mockUid)}`);
  assert.equal(fs.existsSync(expectedWlPath), false, '.wl file must be cleaned up after DICOM link');

  // 7. Manual worklist push re-creates the .wl file
  const repush = (await call(`/api/studies/${study.id}/worklist-push`, {
    cookie: admin,
    method: 'POST',
    expected: 200,
    body: {}
  })).data;
  assert.equal(repush.ok, true);
  assert.equal(fs.existsSync(expectedWlPath), true, 'Manual worklist-push must regenerate .wl file');

  // 8. Strict isolation: switching to Lab mode blocks all Orthanc/MWL routes with 403 RADIOLOGY_MODE_ONLY
  await call('/api/admin/facility-mode', {
    cookie: admin,
    method: 'PUT',
    expected: 200,
    body: { facility_mode: 'lab' }
  });

  const labStatus = await call('/api/orthanc/status', { cookie: admin, expected: 403 });
  assert.equal(labStatus.data.code, 'RADIOLOGY_MODE_ONLY');
  const labTest = await call('/api/orthanc/test', { cookie: admin, method: 'POST', expected: 403, body: {} });
  assert.equal(labTest.data.code, 'RADIOLOGY_MODE_ONLY');
  const labFind = await call(`/api/studies/${study.id}/dicom-studies`, { cookie: admin, expected: 403 });
  assert.equal(labFind.data.code, 'RADIOLOGY_MODE_ONLY');
  const labPush = await call(`/api/studies/${study.id}/worklist-push`, { cookie: admin, method: 'POST', expected: 403, body: {} });
  assert.equal(labPush.data.code, 'RADIOLOGY_MODE_ONLY');
});
