const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const { authRequired, getAuthTokenFromRequest, getUserFromRequest } = require('../middleware/auth');
const { sendMail, getMailConfig } = require('../lib/mailer');
const { issueResetToken, resetTokenDigest } = require('../lib/accountSettings');

const router = require('../lib/asyncRouter')();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.vary('Cookie');
  res.vary('Authorization');
  next();
});

function authRateLimit({ name, windowMs, max, includeEmail = false }) {
  return rateLimit({
    windowMs, limit: max, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => `${name}:${rateLimit.ipKeyGenerator(req.ip)}:${includeEmail ? sha256(String(req.body?.email || '').trim().toLowerCase()) : ''}`,
    message: { message: '请求过于频繁，请稍后再试。' },
  });
}


const GENERIC_RESET_MESSAGE = '如果该邮箱存在，重置密码邮件将会发送。';
const PASSWORD_RULE_MESSAGE = '密码至少 8 位，并且需要同时包含字母和数字。';
const MAX_LOGIN_FAILURES = 5;
const LOGIN_LOCK_MINUTES = 15;
const { signToken, publicUser, setAuthCookie, clearAuthCookie } = require('../lib/authSession');

function sha256(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function validatePassword(password) {
  if (Buffer.byteLength(password, 'utf8') > 72) return '密码不能超过 72 字节。';
  if (password.length < 8) return PASSWORD_RULE_MESSAGE;
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return PASSWORD_RULE_MESSAGE;
  return '';
}

function logAuthError(operation, error) {
  const code = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,39}$/.test(error.code)
    ? error.code
    : 'UNEXPECTED_ERROR';
  console.error(`[auth/${operation}] ${code}`);
}

function safeSiteUrl(value) {
  const fallback = 'https://moooncci.cn';
  const input = String(value || fallback).trim();

  try {
    const parsed = new URL(input);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : fallback;
  } catch {
    return fallback;
  }
}

router.post('/register', authRateLimit({ name: 'register', windowMs: 60 * 60 * 1000, max: 8 }), async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!username || !email || !password) {
      return res.status(400).json({ message: '请填写用户名、邮箱和密码。' });
    }

    if (username.length < 2 || username.length > 30) {
      return res.status(400).json({ message: '用户名长度需要在 2 到 30 个字符之间。' });
    }
    if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: '请填写有效的邮箱地址。' });
    }

    const passwordError = validatePassword(password);
    if (passwordError) {
      return res.status(400).json({ message: passwordError });
    }

    const [sameUsername] = await db.query('SELECT id FROM users WHERE username=? LIMIT 1', [username]);
    if (sameUsername[0]) {
      return res.status(409).json({ message: '用户名已被占用。' });
    }

    const [sameEmail] = await db.query('SELECT id FROM users WHERE email=? LIMIT 1', [email]);
    if (sameEmail[0]) {
      return res.status(409).json({ message: '该邮箱已注册。' });
    }


    const passwordHash = await bcrypt.hash(password, 10);

    await db.query(
      `
      INSERT INTO users
      (username, email, password_hash, role, status, can_comment)
      VALUES (?, ?, ?, 'user', 'active', 1)
      `,
      [username, email, passwordHash]
    );

    res.json({ message: 'Registered successfully.' });
  } catch (err) {
    logAuthError('register', err);

    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: '用户名或邮箱已存在。' });
    }

    res.status(500).json({ message: '注册失败，请稍后再试。' });
  }
});

router.post('/login', authRateLimit({ name: 'login', windowMs: 15 * 60 * 1000, max: 10, includeEmail: true }), async (req, res) => {
  let accountId = null;
  res.once('finish', () => {
    const result = {200:'success',401:'failed',403:'disabled',423:'locked',500:'error'}[res.statusCode];
    if (result) require('../services/securityEvents').login(req, 'password', result, accountId);
  });
  const sessionStartedAt = Date.now();
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({ message: '请填写邮箱和密码。' });
    }

    const [rows] = await db.query('SELECT *,locked_until > NOW() AS login_locked FROM users WHERE email=? LIMIT 1', [email]);
    const user = rows[0];
    accountId = user?.id ?? null;

    if (!user) {
      return res.status(401).json({ message: '邮箱或密码错误。' });
    }

    if (user.status === 'disabled') {
      return res.status(403).json({ message: '该账号已被禁用。' });
    }

    if (user.login_locked) {
      return res.status(423).json({
        message: '该账号已被临时锁定，请稍后再试。',
      });
    }

    const ok = await bcrypt.compare(password, user.password_hash);

    const [updated] = ok
      ? await db.execute(
        `UPDATE users SET login_attempts=0,locked_until=NULL
         WHERE id=? AND BINARY email=? AND BINARY password_hash=? AND status='active'
           AND (locked_until IS NULL OR locked_until<=NOW())`,
        [user.id, user.email, user.password_hash]
      )
      : await db.execute(
        `UPDATE users
         SET login_attempts=IF(locked_until IS NULL,login_attempts,0)+1,
             locked_until=IF(login_attempts>=?,DATE_ADD(NOW(), INTERVAL ? MINUTE),NULL)
         WHERE id=? AND BINARY email=? AND BINARY password_hash=? AND status='active'
           AND (locked_until IS NULL OR locked_until<=NOW())`,
        [MAX_LOGIN_FAILURES, LOGIN_LOCK_MINUTES, user.id, user.email, user.password_hash]
      );
    const [currentRows] = await db.query(
      `SELECT id,username,email,password_hash,role,status,can_comment,ui_locale,
              locked_until > NOW() AS login_locked FROM users WHERE id=?`,
      [user.id]
    );
    const current = currentRows[0];
    if (current?.status === 'disabled') return res.status(403).json({ message: '该账号已被禁用。' });
    if (current?.login_locked) return res.status(423).json({ message: '该账号已被临时锁定，请稍后再试。' });
    if (!ok || !updated.affectedRows || !current || current.email !== user.email || current.password_hash !== user.password_hash) {
      return res.status(401).json({ message: '邮箱或密码错误。' });
    }

    setAuthCookie(req, res, signToken(current, sessionStartedAt));

    res.json({
      message: '登录成功。',
      user: publicUser(current),
    });
  } catch (err) {
    logAuthError('login', err);
    res.status(500).json({ message: '登录失败，请稍后再试。' });
  }
});

// Public session probe: anonymous visitors are a normal state, not an HTTP error.
router.get('/session', async (req, res) => {
  try {
    const user = await getUserFromRequest(req);
    res.json({ user: user && user.status !== 'disabled' ? publicUser(user) : null });
  } catch (error) {
    if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
      return res.json({ user: null });
    }
    res.status(503).json({ message: '认证服务暂时不可用，请稍后重试。' });
  }
});

router.get('/me', authRequired, async (req, res) => {
  res.json({ user: publicUser(req.user) });
});

const logoutLimiter = rateLimit({
  windowMs: 60000, limit: 120, standardHeaders: true, legacyHeaders: false,
  skip: req => !getAuthTokenFromRequest(req),
  keyGenerator: req => sha256(getAuthTokenFromRequest(req) || ''),
  message: { message: '退出请求过于频繁，请一分钟后重试。' },
});
router.post('/logout', logoutLimiter, async (req, res) => {
  const token = getAuthTokenFromRequest(req);
  if (token) {
    let payload;
    try { payload = jwt.verify(token, process.env.JWT_SECRET); }
    catch (error) {
      if (!['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) throw error;
    }
    if (payload) {
      // Persist revocation before reporting success, including across PM2 workers/restarts.
      await db.query('INSERT IGNORE INTO auth_revocations (token_hash,expires_at) VALUES (?,?)',
        [sha256(token), payload.exp ? payload.exp * 1000 : 9223372036854775807n.toString()]);
      await db.query('DELETE FROM auth_revocations WHERE expires_at<? LIMIT 100', [Date.now()]);
    }
  }
  clearAuthCookie(req, res);
  res.json({ message: '已退出登录。' });
});

router.post('/forgot-password', authRateLimit({ name: 'forgot-password', windowMs: 60 * 60 * 1000, max: 5, includeEmail: true }), async (req, res) => {
  let rawToken;
  try {
    const email = String(req.body.email || '').trim().toLowerCase();

    if (!email) {
      return res.status(400).json({ message: '请填写邮箱。' });
    }

    const [rows] = await db.query(
      "SELECT id, username, email, ui_locale FROM users WHERE email=? AND status='active' LIMIT 1",
      [email]
    );

    const user = rows[0];
    if (!user || user.email.endsWith('@oauth.invalid')) {
      return res.json({ message: GENERIC_RESET_MESSAGE });
    }

    rawToken = await issueResetToken(user);

    const config = await getMailConfig();
    const siteUrl = safeSiteUrl(config.site_url || process.env.SITE_URL);
    const resetUrl = require('../lib/loginDestination').resetLink(siteUrl,rawToken,req.body.return_to);
    const mailResult = await sendMail({
      to: user.email,
      ...require('../lib/serverMessages').passwordReset(user.ui_locale||'zh-CN',resetUrl),
    });

    if (!mailResult.sent) {
      throw new Error(mailResult.reason || 'Password reset email was not sent.');
    }

    res.json({ message: GENERIC_RESET_MESSAGE });
  } catch (err) {
    logAuthError('forgot-password', err);
    if (rawToken) {
      try {
        await db.query('DELETE FROM password_resets WHERE token_hash=? AND used_at IS NULL', [resetTokenDigest(rawToken)]);
      } catch (cleanupError) {
        logAuthError('forgot-password-cleanup', cleanupError);
      }
    }
    res.json({ message: GENERIC_RESET_MESSAGE });
  }
});

router.post('/reset-password', authRateLimit({ name: 'reset-password', windowMs: 60 * 60 * 1000, max: 10 }), async (req, res) => {
  try {
    const token = String(req.body.token || '').trim();
    const password = String(req.body.password || '');

    if (!token || !password) {
      return res.status(400).json({ message: '缺少重置凭证或新密码。' });
    }
    const passwordError = validatePassword(password);
    if (passwordError) return res.status(400).json({ message: passwordError });
    const invalidReset = { message: '重置链接无效或已过期，请重新获取。' };
    const tokenHash = resetTokenDigest(token);
    if (!tokenHash) return res.status(400).json(invalidReset);
    const [candidates] = await db.query(
      'SELECT user_id FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>NOW()',
      [tokenHash]
    );
    if (!candidates[0]) return res.status(400).json(invalidReset);
    const userId = candidates[0].user_id;
    const passwordHash = await bcrypt.hash(password, 10);
    const connection = await db.getConnection();

    try {
      await connection.beginTransaction();

      // Acquire the user lock before touching reset records, as in reset issuance.
      const [rows] = await connection.query('SELECT status FROM users WHERE id=? FOR UPDATE', [userId]);
      if (rows[0]?.status !== 'active') {
        await connection.rollback();
        return res.status(400).json(invalidReset);
      }

      const [consumeResult] = await connection.query(
        'UPDATE password_resets SET used_at=NOW() WHERE user_id=? AND token_hash=? AND used_at IS NULL AND expires_at>NOW()',
        [userId, tokenHash]
      );

      if (consumeResult.affectedRows !== 1) {
        await connection.rollback();
        return res.status(400).json(invalidReset);
      }

      await connection.query('DELETE FROM password_resets WHERE user_id=? AND used_at IS NULL', [userId]);
      await connection.query('UPDATE users SET password_hash=?,login_attempts=0,locked_until=NULL WHERE id=?', [passwordHash, userId]);
      await connection.query(
        'INSERT INTO auth_invalidations (user_id,invalid_before) VALUES (?,?) ON DUPLICATE KEY UPDATE invalid_before=GREATEST(invalid_before,VALUES(invalid_before))',
        [userId, Date.now()]
      );
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    } finally {
      connection.release();
    }

    res.json({ message: '密码已重置，请使用新密码登录。' });
  } catch (err) {
    logAuthError('reset-password', err);
    res.status(500).json({ message: '密码重置失败，请稍后再试。' });
  }
});

module.exports = router;
