'use strict';

const crypto = require('node:crypto');

module.exports = function registerAuthRoutes(app, {
  db,
  cleanText,
  requireAuth,
  resolveSessionUser,
  resolveUserRecordPermissions,
  extractRawSessionToken,
  sessionCsrfToken,
  setSessionCookie,
  clearSessionCookie,
  getHomeRouteForRole,
  closeEventStreams,
  checkLoginRateLimit,
  recordRateAttempt,
  clearFailedLogin,
  releaseIpLoginAttempt,
  ipLoginAttemptsMap,
  LOGIN_MAX_ATTEMPTS_PER_IP,
  SESSION_TTL_SECONDS,
  DUMMY_PASSWORD_HASH,
  logNonFatal
}) {
  app.post('/api/login', async (req, res) => {
    try {
      const username = cleanText(req.body.username, 60).toLowerCase();
      const password = typeof req.body.password === 'string' ? req.body.password : '';

      if (!username || !password) {
        return res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' });
      }

      const rateKey = `${req.ip || 'local'}:${username}`;
      const ipRateKey = req.ip || 'local';
      const userCheck = checkLoginRateLimit(rateKey);
      const rateCheck = userCheck.blocked
        ? userCheck
        : checkLoginRateLimit(ipRateKey, ipLoginAttemptsMap, LOGIN_MAX_ATTEMPTS_PER_IP);
      if (rateCheck.blocked) {
        return res.status(429).json({
          error: `تم تجاوز الحد المسموح لمحاولات تسجيل الدخول. يرجى المحاولة بعد ${Math.ceil(rateCheck.retryAfterSec / 60)} دقيقة.`
        });
      }

      recordRateAttempt(rateKey);
      recordRateAttempt(ipRateKey, ipLoginAttemptsMap);
      const userRow = await db.get(
        `SELECT id, username, password_hash, full_name, role, is_active, must_change_password
         FROM users
         WHERE LOWER(username) = LOWER(?)
         LIMIT 1`,
        [username]
      );

      const passwordOk = db.verifyPassword(password, userRow ? userRow.password_hash : DUMMY_PASSWORD_HASH);
      if (!userRow || !passwordOk) {
        return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
      }

      if (Number(userRow.is_active) !== 1) {
        return res.status(403).json({ error: 'تم تعطيل هذا الحساب من قِبل مدير النظام. تواصل مع الإدارة.' });
      }

      clearFailedLogin(rateKey);
      releaseIpLoginAttempt(ipRateKey);

      await db.run(`DELETE FROM user_sessions WHERE expires_at <= datetime('now')`);

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = db.hashSessionToken(rawToken);
      const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)
        .toISOString()
        .replace('T', ' ')
        .slice(0, 19);

      await db.run(
        `INSERT INTO user_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`,
        [tokenHash, userRow.id, expiresAt]
      );

      setSessionCookie(req, res, rawToken, SESSION_TTL_SECONDS);

      const safeUser = {
        id: userRow.id,
        username: userRow.username,
        full_name: userRow.full_name,
        role: userRow.role,
        is_active: userRow.is_active,
        must_change_password: false
      };

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        csrf_token: sessionCsrfToken(rawToken),
        user: safeUser,
        redirect_to: getHomeRouteForRole(safeUser.role),
        message: `مرحباً ${safeUser.full_name}`
      });
    } catch (err) {
      console.error('POST /api/login error:', err);
      res.status(500).json({ error: 'تعذر إتمام تسجيل الدخول حالياً.' });
    }
  });

  app.post('/api/logout', async (req, res) => {
    try {
      const rawToken = extractRawSessionToken(req);
      if (rawToken) {
        const tokenHash = db.hashSessionToken(rawToken);
        closeEventStreams({ tokenHash });
        await db.run(`DELETE FROM user_sessions WHERE token_hash = ?`, [tokenHash]);
      }
    } catch (err) {
      logNonFatal('POST /api/logout cleanup', err);
    }
    clearSessionCookie(req, res);
    res.setHeader('Clear-Site-Data', '"cache"');
    res.json({ message: 'تم تسجيل الخروج بنجاح.' });
  });

  app.get('/api/me', async (req, res) => {
    try {
      const user = await resolveSessionUser(req);
      if (!user) {
        return res.status(401).json({ authenticated: false, error: 'غير مسجل الدخول.' });
      }
      res.setHeader('Cache-Control', 'no-store');
      const effectivePermissions = await resolveUserRecordPermissions(user);
      return res.json({
        authenticated: true,
        csrf_token: sessionCsrfToken(extractRawSessionToken(req)),
        user,
        record_permissions: effectivePermissions,
        record_department: effectivePermissions.department || '',
        home_url: getHomeRouteForRole(user.role)
      });
    } catch (err) {
      console.error('GET /api/me error:', err);
      return res.status(500).json({ error: 'تعذر التحقق من بيانات المستخدم.' });
    }
  });

  app.post('/api/me/password', requireAuth, (_req, res) => {
    res.status(403).json({
      error: 'تغيير كلمات المرور متاح لمدير النظام من لوحة الإدارة فقط.',
      code: 'ADMIN_PASSWORD_MANAGEMENT_ONLY'
    });
  });
};
