const express = require('express');
const { pool, tx, audit } = require('../db');
const v = require('../lib/validate');
const { badRequest, notFound } = require('../lib/errors');
const { requireUser, requireAdmin } = require('../middleware/auth');
const { createMerchantWithUser, readMerchantInput } = require('./auth');
const serialize = require('../services/serialize');

const router = express.Router();
router.use(requireUser, requireAdmin);

router.get('/merchants', async (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.status) { where.push('m.status = ?'); params.push(String(req.query.status)); }
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q) {
    where.push('(m.business_name LIKE ? OR m.name LIKE ? OR m.email LIKE ? OR m.public_id LIKE ?)');
    const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
    params.push(like, like, like, like);
  }
  const [rows] = await pool.query(
    `SELECT m.*,
       (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.merchant_id = m.id AND p.status IN ('captured','refunded')) AS captured_volume,
       (SELECT COUNT(*) FROM payments p WHERE p.merchant_id = m.id) AS payment_count
     FROM merchants m WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT 500`,
    params
  );
  res.json({ items: rows.map((m) => ({ ...serialize.merchant(m), captured_volume: m.captured_volume, payment_count: m.payment_count })) });
});

router.post('/merchants', async (req, res) => {
  const input = readMerchantInput(req.body || {});
  const { merchantId } = await tx(async (conn) => {
    const ids = await createMerchantWithUser(conn, { ...input, status: 'active' });
    await audit(conn, { actorUserId: req.user.id, merchantId: ids.merchantId, action: 'merchant.create' });
    return ids;
  });
  const [[m]] = await pool.query('SELECT * FROM merchants WHERE id = ?', [merchantId]);
  res.status(201).json(serialize.merchant(m));
});

router.patch('/merchants/:id', async (req, res) => {
  const body = req.body || {};
  const updates = {};
  if (body.status !== undefined) {
    if (!['pending', 'active', 'suspended'].includes(body.status)) throw badRequest('Invalid status', 'status');
    updates.status = body.status;
  }
  if (body.fee_bps !== undefined) {
    if (!Number.isInteger(body.fee_bps) || body.fee_bps < 0 || body.fee_bps > 1000) throw badRequest('fee_bps must be an integer from 0 to 1000', 'fee_bps');
    updates.fee_bps = body.fee_bps;
  }
  if (body.linked_account_id !== undefined) {
    const acc = v.optString(body.linked_account_id, 'linked_account_id', 40);
    if (acc && !/^acc_[A-Za-z0-9]{14}$/.test(acc)) throw badRequest('linked_account_id must look like acc_XXXXXXXXXXXXXX', 'linked_account_id');
    updates.linked_account_id = acc;
  }
  if (!Object.keys(updates).length) throw badRequest('Nothing to update');

  const [[m]] = await pool.query('SELECT id FROM merchants WHERE public_id = ?', [req.params.id]);
  if (!m) throw notFound('Merchant not found');
  await tx(async (conn) => {
    await conn.query('UPDATE merchants SET ? WHERE id = ?', [updates, m.id]);
    await audit(conn, { actorUserId: req.user.id, merchantId: m.id, action: 'merchant.update', details: updates });
  });
  const [[fresh]] = await pool.query('SELECT * FROM merchants WHERE id = ?', [m.id]);
  res.json(serialize.merchant(fresh));
});

router.get('/audit-logs', async (req, res) => {
  const [rows] = await pool.query(
    `SELECT a.id, a.action, a.details, a.created_at, u.email AS actor_email, m.business_name AS merchant_name
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id LEFT JOIN merchants m ON m.id = a.merchant_id
     ORDER BY a.id DESC LIMIT 200`
  );
  res.json({ items: rows.map((r) => ({ ...r, created_at: serialize.ts(r.created_at) })) });
});

module.exports = router;
