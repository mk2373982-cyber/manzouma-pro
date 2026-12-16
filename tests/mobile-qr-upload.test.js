'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const fetch = require('./helpers/fetch');
const { startTestServer } = require('./helpers/server');
const { createMobileUploadService } = require('../modules/mobile-upload');

test('Mobile QR Drop: fresh token invalidates previous, single-use upload succeeds, reuse & invalid/expired tokens rejected', { timeout: 60000 }, async (t) => {
  const { base, call, login } = await startTestServer(t, {
    PUBLIC_BASE_URL: 'https://clinic.example.trycloudflare.com'
  });
  const admin = await login('admin', 'testadmin');
  const study = (await call('/api/studies', {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {
      full_name: 'مريض اختبار الموبايل',
      age: 34,
      gender: 'ذكر',
      modality: 'X-Ray',
      study_name: 'Chest X-Ray',
      price: 200,
      paid_amount: 200
    }
  })).data;

  // 1. Mint first QR token
  const qr1 = (await call(`/api/studies/${study.id}/qr-upload-token`, {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {}
  })).data;
  assert.match(qr1.token, /^[0-9a-f]{48}$/);
  assert.ok(qr1.qr_data_url.startsWith('data:image/png;base64,'));
  assert.equal(qr1.uses_public_base_url, true);
  assert.equal(qr1.upload_url, `https://clinic.example.trycloudflare.com/mobile-upload.html?token=${qr1.token}`);

  // 2. Mint second QR token for same study -> automatically revokes first token
  const qr2 = (await call(`/api/studies/${study.id}/qr-upload-token`, {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {}
  })).data;
  assert.notEqual(qr2.token, qr1.token);

  const info1 = await fetch(`${base}/api/mobile-upload/${qr1.token}/info`);
  assert.equal(info1.status, 410, 'Previous token must be invalidated when a fresh QR is minted');

  const info2 = await fetch(`${base}/api/mobile-upload/${qr2.token}/info`);
  assert.equal(info2.status, 200);
  const info2Data = await info2.json();
  assert.equal(info2Data.patient_name, 'مريض اختبار الموبايل');
  assert.equal(info2Data.study_id, undefined, 'Public info must not leak extra internal fields');

  // 3. Reject dangerous executable upload without consuming token? (or rejected with 400)
  const badForm = new FormData();
  badForm.append('images', new Blob(['#!/bin/sh\nrm -rf /'], { type: 'application/x-sh' }), 'evil.sh');
  const badRes = await fetch(`${base}/api/mobile-upload/${qr2.token}`, { method: 'POST', body: badForm });
  assert.equal(badRes.status, 400);

  // 4. Upload valid PDF via mobile QR token (no login cookie!)
  const pdfDoc = await PDFDocument.create();
  pdfDoc.addPage();
  const pdfBytes = await pdfDoc.save();
  const goodForm = new FormData();
  goodForm.append('images', new Blob([pdfBytes], { type: 'application/pdf' }), 'تقرير_خارجي.pdf');

  const uploadRes = await fetch(`${base}/api/mobile-upload/${qr2.token}`, {
    method: 'POST',
    body: goodForm
  });
  assert.equal(uploadRes.status, 201, await uploadRes.clone().text());
  const uploadData = await uploadRes.json();
  assert.equal(uploadData.ok, true);
  assert.equal(uploadData.added_count, 1);

  // 5. Reuse of the same token is strictly refused (410)
  const replayForm = new FormData();
  replayForm.append('images', new Blob([pdfBytes], { type: 'application/pdf' }), 'second.pdf');
  const replayRes = await fetch(`${base}/api/mobile-upload/${qr2.token}`, {
    method: 'POST',
    body: replayForm
  });
  assert.equal(replayRes.status, 410, 'Used token must not be reusable');

  // 6. Invalid token is rejected (404)
  const invalidRes = await fetch(`${base}/api/mobile-upload/not-a-valid-token/info`);
  assert.equal(invalidRes.status, 404);

  // 7. Explicit revoke on modal close blocks upload (410)
  const qr3 = (await call(`/api/studies/${study.id}/qr-upload-token`, {
    cookie: admin,
    method: 'POST',
    expected: 201,
    body: {}
  })).data;
  await call(`/api/studies/${study.id}/qr-upload-token/${qr3.token}`, {
    cookie: admin,
    method: 'DELETE',
    expected: 200
  });
  const revokedInfo = await fetch(`${base}/api/mobile-upload/${qr3.token}/info`);
  assert.equal(revokedInfo.status, 410);

  // 8. Token grants zero access to authenticated APIs
  const unauthStudies = await fetch(`${base}/api/studies`, {
    headers: { Authorization: `Bearer ${qr3.token}` }
  });
  assert.equal(unauthStudies.status, 401);

  // 9. Unit check: expired token is rejected with 410
  const svc = createMobileUploadService({ defaultTtlMs: 1000 });
  const exp = svc.createToken({ studyId: 99, patientName: 'Test', ttlMs: 1000 });
  // Simulate expiry via direct peek after advancing time check with a tiny custom service
  const checkNow = svc.peekToken(exp.token);
  assert.equal(checkNow.valid, true);
  checkNow.entry.expiresAt = Date.now() - 1;
  const expiredCheck = svc.peekToken(exp.token);
  assert.equal(expiredCheck.valid, false);
  assert.equal(expiredCheck.status, 410);
  assert.equal(expiredCheck.reason, 'expired');
});
