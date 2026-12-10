const jwt = require('jsonwebtoken');
const db = require('../db');
const crypto = require('crypto');

const AUTH_COOKIE_NAME = 'mooncci_token';

function isAdminLike(user) {
  return user?.role === 'owner' || user?.role === 'admin';
}

function isEditorLike(user) {
  return user?.role === 'owner' || user?.role === 'admin' || user?.role === 'editor';
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const output = {};

  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;

    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;

    try {
      output[key] = decodeURIComponent(value);
    } catch {
      output[key] = value;
    }
  }

  return output;
}

function getAuthTokenFromRequest(req) {
  const header = req.headers.authorization || '';

  if (header.startsWith('Bearer ')) {
    const bearerToken = header.slice(7).trim();

    if (bearerToken && bearerToken !== 'undefined' && bearerToken !== 'null') {
      return bearerToken;
    }
  }

  return parseCookies(req)[AUTH_COOKIE_NAME] || null;
}

async function getUserFromRequest(req, connection, { lockUser = false } = {}) {
  const token = getAuthTokenFromRequest(req);
  if (!token) return null;

  const payload = jwt.verify(token, process.env.JWT_SECRET);

  const [rows] = await (connection || db).query(
    `SELECT id, username, email, role, status, can_comment, ui_locale FROM users
     WHERE id=?
       AND NOT EXISTS (SELECT 1 FROM auth_revocations WHERE token_hash=?)
       AND NOT EXISTS (SELECT 1 FROM auth_invalidations WHERE user_id=users.id AND invalid_before>=?)
     LIMIT 1${lockUser ? ' FOR UPDATE' : ''}`,
    [payload.id, crypto.createHash('sha256').update(token).digest('hex'), payload.sessionStartedAt || Number(payload.iat || 0) * 1000]
  );

  // The request guard already tracks activity before transactional rechecks.
  if (!connection && rows[0] && rows[0].status !== 'disabled' && require('../services/loginSessions').enabled()) {
    await require('../services/loginSessions').register(req, payload, token);
  }
  return rows[0] || null;
}

async function authRequired(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.vary('Cookie');
  res.vary('Authorization');
  if (req.service) return next();
  try {
    const user = await getUserFromRequest(req);

    if (!user) {
      return res.status(401).json({ message: 'Please log in first.' });
    }

    if (user.status === 'disabled') {
      return res.status(403).json({ message: 'This account is disabled.' });
    }

    req.user = user;
    next();
  } catch (error) {
    if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
      return res.status(401).json({ message: 'Login session expired. Please log in again.' });
    }
    return res.status(503).json({ message: '认证服务暂时不可用，请稍后重试。' });
  }
}

function adminOnly(req, res, next) {
  if (!isAdminLike(req.user)) {
    return res.status(403).json({ message: 'Owner or admin permission is required.' });
  }

  next();
}

function ownerOnly(req, res, next) {
  if (req.user?.role !== 'owner') {
    return res.status(403).json({ message: 'Owner permission is required.' });
  }

  next();
}

function editorOrAdmin(req, res, next) {
  if (!isEditorLike(req.user)) {
    return res.status(403).json({ message: 'Owner, admin or editor permission is required.' });
  }

  next();
}

module.exports = {
  AUTH_COOKIE_NAME,
  authRequired,
  adminOnly,
  ownerOnly,
  editorOrAdmin,
  getAuthTokenFromRequest,
  getUserFromRequest,
  isAdminLike,
  isEditorLike,
};
