const jwt = require('jsonwebtoken');
const config = require('../config');
const { pool } = require('../db');
const { sha256Hex, safeEqual } = require('../lib/crypto');
const { ApiError, unauthorized, forbidden } = require('../lib/errors');

const COOKIE = 'gp_session';
const SESSION_HOURS = 12;

function issueSession(res, userId) {
  const token = jwt.sign({ uid: userId }, config.jwtSecret, { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.env === 'production',
    maxAge: SESSION_HOURS * 3600 * 1000,
    path: '/',
  });
}

function clearSession(res) {
  res.clearCookie(COOKIE, { path: '/' });
}

// Dashboard requests: httpOnly session cookie. User and merchant are re-read
// on every request so suspensions take effect immediately.
async function requireUser(req, res, next) {
  const token = req.cookies?.[COOKIE];
  if (!token) throw unauthorized('Please log in');
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    clearSession(res);
    throw unauthorized('Your session has expired. Please log in again.');
  }
  const [[user]] = await pool.query('SELECT id, merchant_id, name, email, role FROM users WHERE id = ?', [payload.uid]);
  if (!user) throw unauthorized('Please log in');
  let merchant = null;
  if (user.merchant_id) {
    [[merchant]] = await pool.query('SELECT * FROM merchants WHERE id = ?', [user.merchant_id]);
    if (merchant?.status === 'suspended') throw forbidden('This merchant account is suspended');
  }
  req.user = user;
  req.merchant = merchant;
  // Admins see every merchant; merchant users only their own.
  req.scopeMerchantId = user.role === 'admin' ? null : user.merchant_id;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') throw forbidden('Admin access required');
  next();
}

function requireMerchant(req, res, next) {
  if (!req.merchant) throw forbidden('This action is only available to merchant accounts');
  next();
}

// Cookie-authenticated writes must be JSON (or have no body): blocks cross-site
// form posts (CSRF), on top of the SameSite=Lax session cookie.
// req.is() returns null when there is no body and false for any other type.
function requireJsonForWrites(req, res, next) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.is('application/json') === false) {
    throw new ApiError(415, 'BAD_REQUEST_ERROR', 'Content-Type must be application/json');
  }
  next();
}

// Merchant API: HTTP Basic auth with key_id:key_secret, like Razorpay.
async function requireApiKey(req, res, next) {
  const header = req.get('authorization') || '';
  if (!header.startsWith('Basic ')) throw unauthorized('Use HTTP Basic auth with your key_id and key_secret');
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  const keyId = sep > 0 ? decoded.slice(0, sep) : '';
  const secret = sep > 0 ? decoded.slice(sep + 1) : '';
  if (!keyId || !secret) throw unauthorized('Use HTTP Basic auth with your key_id and key_secret');

  const [[key]] = await pool.query(
    'SELECT id, merchant_id, secret_hash, mode FROM api_keys WHERE key_id = ? AND revoked_at IS NULL',
    [keyId]
  );
  if (!key || !safeEqual(sha256Hex(secret), key.secret_hash)) throw unauthorized('Invalid API key');
  if (key.mode !== config.mode) throw unauthorized(`This is a ${key.mode} mode key, but the platform is running in ${config.mode} mode`);

  const [[merchant]] = await pool.query('SELECT * FROM merchants WHERE id = ?', [key.merchant_id]);
  if (!merchant || merchant.status === 'suspended') throw forbidden('This merchant account is suspended');

  pool.query('UPDATE api_keys SET last_used_at = UTC_TIMESTAMP() WHERE id = ?', [key.id]).catch(() => {});
  req.merchant = merchant;
  next();
}

module.exports = { issueSession, clearSession, requireUser, requireAdmin, requireMerchant, requireJsonForWrites, requireApiKey };
