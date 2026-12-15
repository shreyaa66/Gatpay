// Public endpoints used by the hosted checkout page (/pay/:orderId).
const express = require('express');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { pool } = require('../db');
const provider = require('../provider/razorpay');
const { badRequest, notFound } = require('../lib/errors');
const { syncPayment } = require('../services/payments');

const router = express.Router();
router.use(rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false }));

async function loadOrder(publicId) {
  const [[order]] = await pool.query(
    `SELECT o.*, m.business_name, m.status AS merchant_status
     FROM orders o JOIN merchants m ON m.id = o.merchant_id WHERE o.public_id = ?`,
    [publicId]
  );
  if (!order) throw notFound('This payment link is invalid');
  return order;
}

function redirectUrl(order, paymentPublicId) {
  if (!order.callback_url) return null;
  const u = new URL(order.callback_url);
  u.searchParams.set('gatpay_order_id', order.public_id);
  if (paymentPublicId) u.searchParams.set('gatpay_payment_id', paymentPublicId);
  return u.toString();
}

router.get('/orders/:id', async (req, res) => {
  const order = await loadOrder(req.params.id);
  res.json({
    order: {
      id: order.public_id,
      amount: order.amount,
      currency: order.currency,
      description: order.description,
      receipt: order.receipt,
      status: order.status,
    },
    merchant: { name: order.business_name, accepting_payments: order.merchant_status === 'active' },
    mode: order.mode,
    razorpay: { key_id: config.razorpay.keyId, order_id: order.provider_order_id },
    prefill: { name: order.customer_name, email: order.customer_email, contact: order.customer_contact },
    redirect_url: order.status === 'paid' ? redirectUrl(order) : null,
  });
});

router.post('/orders/:id/verify', async (req, res) => {
  const order = await loadOrder(req.params.id);
  const { razorpay_order_id: rzpOrderId, razorpay_payment_id: rzpPaymentId, razorpay_signature: signature } = req.body || {};
  if (![rzpOrderId, rzpPaymentId, signature].every((s) => typeof s === 'string' && s.length > 0 && s.length < 200)) {
    throw badRequest('Missing payment details');
  }
  if (rzpOrderId !== order.provider_order_id) throw badRequest('Payment does not belong to this order');
  if (!provider.verifyPaymentSignature(rzpOrderId, rzpPaymentId, signature)) throw badRequest('Payment signature is invalid');

  // The signature proves the payment came from Razorpay; the status still
  // comes from Razorpay's API, never from the browser.
  const payment = await syncPayment(rzpPaymentId);
  const fresh = await loadOrder(req.params.id);
  res.json({
    order_status: fresh.status,
    payment_id: payment?.public_id || null,
    payment_status: payment?.status || null,
    redirect_url: fresh.status === 'paid' ? redirectUrl(fresh, payment?.public_id) : null,
  });
});

module.exports = router;
