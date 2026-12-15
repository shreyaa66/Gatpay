const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { pool, tx, audit } = require('../db');
const config = require('../config');
const v = require('../lib/validate');
const { ApiError, unauthorized } = require('../lib/errors');
const { newId, randomString } = require('../lib/crypto');
const { issueSession, clearSession, requireUser } = require('../middleware/auth');
const serialize = require('../services/serialize');

const router = express.Router();

const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false, skipSuccessfulRequests: true });
const signupLimiter = rateLimit({ windowMs: 60 * 60_000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false });

// A fixed hash so failed logins for unknown emails take as long as real ones.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

async function createMerchantWithUser(conn, { name, businessName, email, mobile, password, status }) {
  const [[taken]] = await conn.query(
    'SELECT (SELECT COUNT(*) FROM users WHERE email = ?) + (SELECT COUNT(*) FROM merchants WHERE email = ?) AS n',
    [email, email]
  );
  if (taken.n > 0) throw new ApiError(409, 'BAD_REQUEST_ERROR', 'An account with this email already exists', 'email');
  const [m] = await conn.query(
    'INSERT INTO merchants (public_id, name, business_name, email, mobile, status, webhook_secret) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [newId('mid'), name, businessName, email, mobile, status, randomString(32)]
  );
  const hash = await bcrypt.hash(password, 12);
  const [u] = await conn.query(
    "INSERT INTO users (merchant_id, name, email, password_hash, role) VALUES (?, ?, ?, ?, 'merchant')",
    [m.insertId, name, email, hash]
  );
  return { merchantId: m.insertId, userId: u.insertId };
}

function readMerchantInput(body) {
  return {
    name: v.reqString(body.name, 'name', 120),
    businessName: v.reqString(body.business_name, 'business_name', 160),
    email: v.email(body.email, 'email', { required: true }),
    mobile: v.contact(body.mobile, 'mobile'),
    password: v.password(body.password),
  };
}

router.post('/signup', signupLimiter, async (req, res) => {
  const input = readMerchantInput(req.body || {});
  const { merchantId, userId } = await tx(async (conn) => {
    const ids = await createMerchantWithUser(conn, { ...input, status: 'pending' });
    await audit(conn, { actorUserId: ids.userId, merchantId: ids.merchantId, action: 'merchant.signup' });
    return ids;
  });
  issueSession(res, userId);
  res.status(201).json({ ok: true, merchant_id: merchantId });
});

router.post('/login', loginLimiter, async (req, res) => {
  const email = v.email(req.body?.email, 'email', { required: true });
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const [[user]] = await pool.query('SELECT id, password_hash FROM users WHERE email = ?', [email]);
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) throw unauthorized('Incorrect email or password');
  await pool.query('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [user.id]);
  issueSession(res, user.id);
  res.json({ ok: true });
});

router.post('/logout', (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

router.get('/me', requireUser, (req, res) => {
  res.json({
    user: { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role },
    merchant: req.merchant ? serialize.merchant(req.merchant) : null,
    platform: { mode: config.mode, public_url: config.publicUrl },
  });
});

module.exports = { router, createMerchantWithUser, readMerchantInput };
