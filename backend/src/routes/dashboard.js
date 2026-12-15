// Session-authenticated API used by the React dashboard.
const express = require('express');
const config = require('../config');
const { pool, tx, audit } = require('../db');
const v = require('../lib/validate');
const { badRequest, notFound, ApiError } = require('../lib/errors');
const { randomString, sha256Hex } = require('../lib/crypto');
const { requireUser, requireMerchant } = require('../middleware/auth');
const { createOrder } = require('../services/orders');
const { createRefund } = require('../services/refunds');
const { syncPayment } = require('../services/payments');
const { enqueueEvent } = require('../services/events');
const { PAYMENT_SELECT, ORDER_SELECT, REFUND_SELECT, scope } = require('../services/queries');
const serialize = require('../services/serialize');

const router = express.Router();
router.use(requireUser);

const TZ = () => config.reportTzOffset;
const CAPTURED = "('captured','refunded')";

function pageParams(query) {
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 20, 1), 100);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  return { limit, page, offset: (page - 1) * limit };
}

// Builds WHERE clauses shared by list endpoints.
function listFilters(req, alias, { searchColumns = [] } = {}) {
  const [scopeSql, params] = scope(req.scopeMerchantId, alias);
  const where = [scopeSql];
  const from = v.date(req.query.from, 'from');
  const to = v.date(req.query.to, 'to');
  if (from) { where.push(`DATE(CONVERT_TZ(${alias}.created_at, '+00:00', ?)) >= ?`); params.push(TZ(), from); }
  if (to) { where.push(`DATE(CONVERT_TZ(${alias}.created_at, '+00:00', ?)) <= ?`); params.push(TZ(), to); }
  if (req.query.status) { where.push(`${alias}.status = ?`); params.push(String(req.query.status)); }
  if (req.query.merchant && req.scopeMerchantId == null) { where.push('m.public_id = ?'); params.push(String(req.query.merchant)); }
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q && searchColumns.length) {
    where.push(`(${searchColumns.map((c) => `${c} LIKE ?`).join(' OR ')})`);
    searchColumns.forEach(() => params.push(`%${q.replace(/[%_\\]/g, '\\$&')}%`));
  }
  return { sql: where.join(' AND '), params };
}

async function paged(res, baseSelect, countFrom, filters, order, pageInfo, mapRow) {
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${countFrom} WHERE ${filters.sql}`, filters.params);
  const [rows] = await pool.query(
    `${baseSelect} WHERE ${filters.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    [...filters.params, pageInfo.limit, pageInfo.offset]
  );
  res.json({ items: rows.map(mapRow), total, page: pageInfo.page, limit: pageInfo.limit });
}

// ---- Overview ----
router.get('/summary', async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
  const [scopeSql, scopeParams] = scope(req.scopeMerchantId, 'p');
  const since = 'p.created_at >= UTC_TIMESTAMP() - INTERVAL ? DAY';

  const [[totals]] = await pool.query(
    `SELECT COUNT(*) AS payments,
       COALESCE(SUM(p.status IN ${CAPTURED}), 0) AS captured_count,
       COALESCE(SUM(CASE WHEN p.status IN ${CAPTURED} THEN p.amount END), 0) AS captured_volume,
       COALESCE(SUM(p.status = 'failed'), 0) AS failed_count,
       COALESCE(SUM(p.amount_refunded), 0) AS refunded_amount,
       COALESCE(SUM(CASE WHEN p.status IN ${CAPTURED} THEN p.platform_fee END), 0) AS platform_fees
     FROM payments p WHERE ${scopeSql} AND ${since}`,
    [...scopeParams, days]
  );
  const [daily] = await pool.query(
    `SELECT DATE_FORMAT(CONVERT_TZ(p.created_at, '+00:00', ?), '%Y-%m-%d') AS day,
       COALESCE(SUM(p.status IN ${CAPTURED}), 0) AS count,
       COALESCE(SUM(CASE WHEN p.status IN ${CAPTURED} THEN p.amount END), 0) AS volume
     FROM payments p WHERE ${scopeSql} AND ${since} GROUP BY day ORDER BY day`,
    [TZ(), ...scopeParams, days]
  );
  const [methods] = await pool.query(
    `SELECT COALESCE(p.method, 'unknown') AS method, COUNT(*) AS count, SUM(p.amount) AS volume
     FROM payments p WHERE ${scopeSql} AND ${since} AND p.status IN ${CAPTURED}
     GROUP BY method ORDER BY volume DESC`,
    [...scopeParams, days]
  );
  const [recent] = await pool.query(`${PAYMENT_SELECT} WHERE ${scopeSql} ORDER BY p.created_at DESC, p.id DESC LIMIT 5`, scopeParams);

  let merchants = null;
  if (req.scopeMerchantId == null) {
    [[merchants]] = await pool.query(
      "SELECT COUNT(*) AS total, COALESCE(SUM(status = 'pending'), 0) AS pending, COALESCE(SUM(status = 'active'), 0) AS active FROM merchants"
    );
  }

  const attempts = totals.captured_count + totals.failed_count;
  res.json({
    days,
    totals: { ...totals, success_rate: attempts ? totals.captured_count / attempts : null },
    daily,
    methods,
    recent: recent.map(serialize.payment),
    merchants,
  });
});

// ---- Payments ----
router.get('/payments', async (req, res) => {
  const filters = listFilters(req, 'p', {
    searchColumns: ['p.public_id', 'p.provider_payment_id', 'p.email', 'p.contact', 'o.public_id', 'o.receipt'],
  });
  await paged(res, PAYMENT_SELECT, 'FROM payments p JOIN orders o ON o.id = p.order_id JOIN merchants m ON m.id = p.merchant_id',
    filters, 'p.created_at DESC, p.id DESC', pageParams(req.query), serialize.payment);
});

async function findPayment(req) {
  const [scopeSql, params] = scope(req.scopeMerchantId, 'p');
  const [[row]] = await pool.query(`${PAYMENT_SELECT} WHERE p.public_id = ? AND ${scopeSql}`, [req.params.id, ...params]);
  if (!row) throw notFound('Payment not found');
  return row;
}

router.get('/payments/:id', async (req, res) => {
  const row = await findPayment(req);
  const [refunds] = await pool.query(`${REFUND_SELECT} WHERE r.payment_id = ? ORDER BY r.id DESC`, [row.id]);
  const [[order]] = await pool.query(`${ORDER_SELECT} WHERE o.id = ?`, [row.order_id]);
  res.json({
    payment: serialize.payment(row),
    order: serialize.order(order),
    refunds: refunds.map(serialize.refund),
    provider_fee: row.provider_fee,
    provider_tax: row.provider_tax,
  });
});

router.post('/payments/:id/refund', async (req, res) => {
  const amount = req.body?.amount == null || req.body.amount === '' ? undefined : Number(req.body.amount);
  const refund = await createRefund({
    merchantId: req.scopeMerchantId,
    paymentPublicId: req.params.id,
    input: { amount, notes: req.body?.reason ? { reason: String(req.body.reason).slice(0, 200) } : undefined },
    actorUserId: req.user.id,
  });
  res.status(201).json(serialize.refund(refund));
});

// Pulls the latest state from Razorpay (useful when webhooks can't reach you locally).
router.post('/payments/:id/sync', async (req, res) => {
  const row = await findPayment(req);
  const updated = await syncPayment(row.provider_payment_id);
  res.json(serialize.payment(updated));
});

// ---- Orders / payment links ----
router.get('/orders', async (req, res) => {
  const filters = listFilters(req, 'o', { searchColumns: ['o.public_id', 'o.receipt', 'o.description', 'o.customer_email'] });
  await paged(res, ORDER_SELECT, 'FROM orders o JOIN merchants m ON m.id = o.merchant_id', filters, 'o.created_at DESC, o.id DESC', pageParams(req.query), serialize.order);
});

router.post('/orders', requireMerchant, async (req, res) => {
  const body = req.body || {};
  // The dashboard form sends rupees; the API works in paise.
  const rupees = Number(body.amount_rupees);
  if (!Number.isFinite(rupees)) throw badRequest('Enter a valid amount', 'amount');
  const row = await createOrder(req.merchant, {
    amount: Math.round(rupees * 100),
    description: body.description,
    receipt: body.receipt,
    customer: body.customer,
  });
  res.status(201).json(serialize.order(row));
});

// ---- Refunds ----
router.get('/refunds', async (req, res) => {
  const filters = listFilters(req, 'r', { searchColumns: ['r.public_id', 'p.public_id', 'r.provider_refund_id'] });
  await paged(res, REFUND_SELECT, 'FROM refunds r JOIN payments p ON p.id = r.payment_id JOIN merchants m ON m.id = r.merchant_id',
    filters, 'r.created_at DESC, r.id DESC', pageParams(req.query), serialize.refund);
});

// ---- API keys ----
router.get('/keys', requireMerchant, async (req, res) => {
  const [rows] = await pool.query(
    'SELECT key_id, mode, created_at, last_used_at, revoked_at FROM api_keys WHERE merchant_id = ? ORDER BY id DESC',
    [req.merchant.id]
  );
  res.json({ items: rows.map((k) => ({ ...k, created_at: serialize.ts(k.created_at), last_used_at: serialize.ts(k.last_used_at), revoked_at: serialize.ts(k.revoked_at) })) });
});

router.post('/keys', requireMerchant, async (req, res) => {
  if (req.merchant.status !== 'active') throw new ApiError(403, 'MERCHANT_NOT_ACTIVE', 'API keys are available once your account is activated');
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM api_keys WHERE merchant_id = ? AND revoked_at IS NULL', [req.merchant.id]);
  if (n >= 5) throw badRequest('You can have at most 5 active keys. Revoke one first.');
  const keyId = `gp_${config.mode}_${randomString(14)}`;
  const secret = randomString(32);
  await tx(async (conn) => {
    await conn.query('INSERT INTO api_keys (merchant_id, key_id, secret_hash, mode) VALUES (?, ?, ?, ?)', [req.merchant.id, keyId, sha256Hex(secret), config.mode]);
    await audit(conn, { actorUserId: req.user.id, merchantId: req.merchant.id, action: 'api_key.create', details: { key_id: keyId } });
  });
  // The secret is shown exactly once; only its hash is stored.
  res.status(201).json({ key_id: keyId, key_secret: secret, mode: config.mode });
});

router.delete('/keys/:keyId', requireMerchant, async (req, res) => {
  const [r] = await pool.query(
    'UPDATE api_keys SET revoked_at = UTC_TIMESTAMP() WHERE key_id = ? AND merchant_id = ? AND revoked_at IS NULL',
    [req.params.keyId, req.merchant.id]
  );
  if (!r.affectedRows) throw notFound('Key not found');
  await audit(pool, { actorUserId: req.user.id, merchantId: req.merchant.id, action: 'api_key.revoke', details: { key_id: req.params.keyId } });
  res.json({ ok: true });
});

// ---- Webhook settings ----
router.get('/settings', requireMerchant, async (req, res) => {
  res.json({ merchant: serialize.merchant(req.merchant), webhook: { url: req.merchant.webhook_url, secret: req.merchant.webhook_secret } });
});

router.put('/settings/webhook', requireMerchant, async (req, res) => {
  const url = v.url(req.body?.url, 'url', { httpsOnly: config.mode === 'live' });
  if (url && config.mode === 'live') await v.assertPublicHost(url);
  await pool.query('UPDATE merchants SET webhook_url = ? WHERE id = ?', [url, req.merchant.id]);
  await audit(pool, { actorUserId: req.user.id, merchantId: req.merchant.id, action: 'webhook.update', details: { url } });
  res.json({ ok: true, url });
});

router.post('/settings/webhook/rotate', requireMerchant, async (req, res) => {
  const secret = randomString(32);
  await pool.query('UPDATE merchants SET webhook_secret = ? WHERE id = ?', [secret, req.merchant.id]);
  await audit(pool, { actorUserId: req.user.id, merchantId: req.merchant.id, action: 'webhook.rotate_secret' });
  res.json({ secret });
});

router.post('/settings/webhook/test', requireMerchant, async (req, res) => {
  if (!req.merchant.webhook_url) throw badRequest('Set a webhook URL first');
  const id = await enqueueEvent(pool, req.merchant.id, 'ping', { message: 'Test event from GatPay' });
  res.status(201).json({ event_id: id });
});

router.get('/webhook-deliveries', requireMerchant, async (req, res) => {
  const { limit, offset, page } = pageParams(req.query);
  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM webhook_deliveries WHERE merchant_id = ?', [req.merchant.id]);
  const [rows] = await pool.query(
    `SELECT public_id, event, status, attempts, last_status_code, last_error, next_attempt_at, delivered_at, created_at
     FROM webhook_deliveries WHERE merchant_id = ? ORDER BY id DESC LIMIT ? OFFSET ?`,
    [req.merchant.id, limit, offset]
  );
  res.json({
    items: rows.map((d) => ({ ...d, id: d.public_id, public_id: undefined, created_at: serialize.ts(d.created_at), delivered_at: serialize.ts(d.delivered_at), next_attempt_at: serialize.ts(d.next_attempt_at) })),
    total, page, limit,
  });
});

router.post('/webhook-deliveries/:id/retry', requireMerchant, async (req, res) => {
  const [r] = await pool.query(
    "UPDATE webhook_deliveries SET status = 'pending', attempts = 0, next_attempt_at = UTC_TIMESTAMP() WHERE public_id = ? AND merchant_id = ? AND status <> 'delivered'",
    [req.params.id, req.merchant.id]
  );
  if (!r.affectedRows) throw notFound('Delivery not found or already delivered');
  res.json({ ok: true });
});

module.exports = router;
