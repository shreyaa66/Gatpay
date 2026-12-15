// Merchant-facing REST API, authenticated with API keys.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const { requireApiKey } = require('../middleware/auth');
const { notFound } = require('../lib/errors');
const { pagination } = require('../lib/validate');
const { createOrder } = require('../services/orders');
const { createRefund } = require('../services/refunds');
const { PAYMENT_SELECT, ORDER_SELECT, REFUND_SELECT } = require('../services/queries');
const serialize = require('../services/serialize');

const router = express.Router();

router.use(rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false }));
router.use(requireApiKey);

const strip = (obj) => {
  // The merchant API does not need to echo the merchant's own name back.
  const { merchant_name: _ignored, ...rest } = obj;
  return rest;
};
const collection = (items) => ({ entity: 'collection', count: items.length, items: items.map(strip) });

// Orders
router.post('/orders', async (req, res) => {
  const row = await createOrder(req.merchant, req.body || {});
  res.status(201).json(strip(serialize.order(row)));
});

router.get('/orders', async (req, res) => {
  const { count, skip } = pagination(req.query);
  const [rows] = await pool.query(`${ORDER_SELECT} WHERE o.merchant_id = ? ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`, [req.merchant.id, count, skip]);
  res.json(collection(rows.map(serialize.order)));
});

router.get('/orders/:id', async (req, res) => {
  const [[row]] = await pool.query(`${ORDER_SELECT} WHERE o.public_id = ? AND o.merchant_id = ?`, [req.params.id, req.merchant.id]);
  if (!row) throw notFound('Order not found');
  res.json(strip(serialize.order(row)));
});

router.get('/orders/:id/payments', async (req, res) => {
  const [rows] = await pool.query(`${PAYMENT_SELECT} WHERE o.public_id = ? AND p.merchant_id = ? ORDER BY p.id DESC`, [req.params.id, req.merchant.id]);
  res.json(collection(rows.map(serialize.payment)));
});

// Payments
router.get('/payments', async (req, res) => {
  const { count, skip } = pagination(req.query);
  const [rows] = await pool.query(`${PAYMENT_SELECT} WHERE p.merchant_id = ? ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`, [req.merchant.id, count, skip]);
  res.json(collection(rows.map(serialize.payment)));
});

router.get('/payments/:id', async (req, res) => {
  const [[row]] = await pool.query(`${PAYMENT_SELECT} WHERE p.public_id = ? AND p.merchant_id = ?`, [req.params.id, req.merchant.id]);
  if (!row) throw notFound('Payment not found');
  res.json(strip(serialize.payment(row)));
});

router.post('/payments/:id/refund', async (req, res) => {
  const row = await createRefund({ merchantId: req.merchant.id, paymentPublicId: req.params.id, input: req.body || {} });
  res.status(201).json(strip(serialize.refund(row)));
});

router.get('/payments/:id/refunds', async (req, res) => {
  const [rows] = await pool.query(`${REFUND_SELECT} WHERE p.public_id = ? AND r.merchant_id = ? ORDER BY r.id DESC`, [req.params.id, req.merchant.id]);
  res.json(collection(rows.map(serialize.refund)));
});

// Refunds
router.get('/refunds', async (req, res) => {
  const { count, skip } = pagination(req.query);
  const [rows] = await pool.query(`${REFUND_SELECT} WHERE r.merchant_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`, [req.merchant.id, count, skip]);
  res.json(collection(rows.map(serialize.refund)));
});

router.get('/refunds/:id', async (req, res) => {
  const [[row]] = await pool.query(`${REFUND_SELECT} WHERE r.public_id = ? AND r.merchant_id = ?`, [req.params.id, req.merchant.id]);
  if (!row) throw notFound('Refund not found');
  res.json(strip(serialize.refund(row)));
});

module.exports = router;
