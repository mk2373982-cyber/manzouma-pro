'use strict';

const crypto = require('node:crypto');
const os = require('node:os');

const TOKEN_RE = /^[0-9a-f]{48}$/i;
const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes

function detectLanIpv4() {
  try {
    const nets = os.networkInterfaces();
    const candidates = [];
    for (const ifaceList of Object.values(nets || {})) {
      for (const info of ifaceList || []) {
        if (!info || info.family !== 'IPv4' || info.internal) continue;
        const addr = String(info.address || '').trim();
        if (!addr || addr.startsWith('169.254.')) continue;
        candidates.push(addr);
      }
    }
    const preferred = candidates.find((ip) => ip.startsWith('192.168.') || ip.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./.test(ip));
    return preferred || candidates[0] || '';
  } catch (_) {
    return '';
  }
}

function normalizeBaseUrl(raw) {
  const val = String(raw || '').trim().replace(/\/+$/, '');
  if (!val) return '';
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (parsed.username || parsed.password) return '';
    return `${parsed.protocol}//${parsed.host}`;
  } catch (_) {
    return '';
  }
}

function resolveMobileUploadBaseUrl(req, env = process.env) {
  const envPublic = normalizeBaseUrl(env.PUBLIC_BASE_URL || env.RIS_PUBLIC_ORIGIN || '');
  if (envPublic) {
    return { baseUrl: envPublic, usesPublicBaseUrl: true };
  }

  const hostHeader = String(req.get('host') || '').trim();
  const proto = req.secure || req.protocol === 'https' ? 'https' : 'http';
  let port = '';
  if (hostHeader.includes(':')) {
    port = hostHeader.split(':').pop();
  } else if (req.socket && req.socket.localPort) {
    port = String(req.socket.localPort);
  }

  const lanIp = detectLanIpv4();
  if (lanIp) {
    const portSuffix = port && !((proto === 'http' && port === '80') || (proto === 'https' && port === '443'))
      ? `:${port}`
      : '';
    return { baseUrl: `${proto}://${lanIp}${portSuffix}`, usesPublicBaseUrl: false };
  }

  if (hostHeader) {
    return { baseUrl: `${proto}://${hostHeader}`, usesPublicBaseUrl: false };
  }

  return { baseUrl: `http://127.0.0.1:${port || '3000'}`, usesPublicBaseUrl: false };
}

function createMobileUploadService({ defaultTtlMs = DEFAULT_TTL_MS } = {}) {
  const tokens = new Map();

  function pruneOldTokens(now = Date.now()) {
    for (const [key, entry] of tokens.entries()) {
      if (now - entry.expiresAt > 30 * 60 * 1000) {
        tokens.delete(key);
      }
    }
  }

  function revokeTokensForStudy(studyId) {
    const targetId = Number(studyId);
    let count = 0;
    for (const entry of tokens.values()) {
      if (Number(entry.studyId) === targetId && !entry.used && !entry.revoked) {
        entry.revoked = true;
        entry.revokedAt = Date.now();
        count += 1;
      }
    }
    return count;
  }

  function createToken({ studyId, patientName = '', facilityName = '', createdBy = null, ttlMs = defaultTtlMs }) {
    const now = Date.now();
    pruneOldTokens(now);
    revokeTokensForStudy(studyId);

    const safeTtlMs = Math.max(1000, Math.min(Number(ttlMs) || defaultTtlMs, 30 * 60 * 1000));
    const token = crypto.randomBytes(24).toString('hex');
    const entry = {
      token,
      studyId: Number(studyId),
      patientName: String(patientName || '').trim(),
      facilityName: String(facilityName || '').trim(),
      createdBy: createdBy != null ? Number(createdBy) : null,
      createdAt: now,
      expiresAt: now + safeTtlMs,
      used: false,
      revoked: false
    };
    tokens.set(token, entry);
    return {
      token,
      studyId: entry.studyId,
      expiresAt: new Date(entry.expiresAt).toISOString(),
      ttlSeconds: Math.round(safeTtlMs / 1000)
    };
  }

  function peekToken(rawToken) {
    const token = String(rawToken || '').trim().toLowerCase();
    if (!TOKEN_RE.test(token)) {
      return { valid: false, status: 404, reason: 'invalid', message: 'رابط الرفع غير صالح. يرجى مسح رمز QR جديد من الكمبيوتر.' };
    }
    const entry = tokens.get(token);
    if (!entry) {
      return { valid: false, status: 404, reason: 'invalid', message: 'رابط الرفع غير موجود أو منتهي الصلاحية. يرجى مسح رمز QR جديد.' };
    }
    if (entry.used) {
      return { valid: false, status: 410, reason: 'used', message: 'تم استخدام هذا الرابط بالفعل وأُغلق لأسباب أمنية. يرجى مسح رمز QR جديد من الكمبيوتر.' };
    }
    if (entry.revoked) {
      return { valid: false, status: 410, reason: 'revoked', message: 'تم إلغاء هذا الرابط. يرجى توليد رمز QR جديد من الكمبيوتر.' };
    }
    if (Date.now() >= entry.expiresAt) {
      return { valid: false, status: 410, reason: 'expired', message: 'انتهت صلاحية رابط الرفع. يرجى مسح رمز QR جديد من الكمبيوتر.' };
    }
    return { valid: true, status: 200, entry };
  }

  function consumeToken(rawToken) {
    const check = peekToken(rawToken);
    if (!check.valid) return check;
    check.entry.used = true;
    check.entry.usedAt = Date.now();
    return { valid: true, status: 200, entry: check.entry };
  }

  function revokeToken(rawToken, studyId = null) {
    const token = String(rawToken || '').trim().toLowerCase();
    const entry = tokens.get(token);
    if (!entry) return false;
    if (studyId != null && Number(entry.studyId) !== Number(studyId)) return false;
    if (!entry.revoked) {
      entry.revoked = true;
      entry.revokedAt = Date.now();
    }
    return true;
  }

  return {
    createToken,
    peekToken,
    consumeToken,
    revokeToken,
    revokeTokensForStudy,
    resolveMobileUploadBaseUrl
  };
}

module.exports = {
  TOKEN_RE,
  DEFAULT_TTL_MS,
  detectLanIpv4,
  normalizeBaseUrl,
  resolveMobileUploadBaseUrl,
  createMobileUploadService
};
