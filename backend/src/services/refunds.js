const { pool, tx, audit } = require('../db');
const provider = require('../provider/razorpay');
const v = require('../lib/validate');
const { badRequest, notFound } = require('../lib/errors');
const { newId } = require('../lib/crypto');
const { enqueueEvent } = require('./events');
const { syncPayment } = require('./payments');
const { REFUND_SELECT } = require('./queries');
const serialize = require('./serialize');

const STATUS = { processed: 'processed', failed: 'failed' };
const mapStatus = (s) => STATUS[s] || 'pending';

async function loadRefund(conn, id) {
  const [[row]] = await conn.query(`${REFUND_SELECT} WHERE r.id = ?`, [id]);
  return row;
}

// merchantId null = admin acting on any merchant's payment.
async function createRefund({ merchantId, paymentPublicId, input, actorUserId = null }) {
  const reserved = await tx(async (conn) => {
    const [[p]] = await conn.query(
      `SELECT p.*, o.linked_account_id FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE p.public_id = ? ${merchantId == null ? '' : 'AND p.merchant_id = ?'} FOR UPDATE`,
      merchantId == null ? [paymentPublicId] : [paymentPublicId, merchantId]
    );
    if (!p) throw notFound('Payment not found');
    if (p.status !== 'captured' && p.status !== 'refunded') throw badRequest('Only captured payments can be refunded');

    const [[{ reserved }]] = await conn.query(
      "SELECT COALESCE(SUM(amount), 0) AS reserved FROM refunds WHERE payment_id = ? AND status IN ('pending', 'processed')",
      [p.id]
    );
    const remaining = p.amount - Math.max(Number(reserved), p.amount_refunded);
    if (remaining <= 0) throw badRequest('This payment has already been fully refunded');

    const amount = input.amount == null ? remaining : v.amount(input.amount);
    if (amount > remaining) throw badRequest(`Refund amount exceeds the refundable balance of ${remaining} paise`, 'amount');
    // With Route, the transfer to the merchant is reversed in full, so only full refunds are safe.
    if (p.linked_account_id && amount !== p.amount) {
      throw badRequest('Payments settled to a linked account can only be refunded in full', 'amount');
    }

    const notes = v.notes(input.notes);
    const publicId = newId('rfnd');
    const [res] = await conn.query(
      'INSERT INTO refunds (public_id, merchant_id, payment_id, amount, currency, notes) VALUES (?, ?, ?, ?, ?, ?)',
      [publicId, p.merchant_id, p.id, amount, p.currency, JSON.stringify(notes)]
    );
    await audit(conn, { actorUserId, merchantId: p.merchant_id, action: 'refund.create', details: { refund: publicId, payment: p.public_id, amount } });
    return { id: res.insertId, publicId, amount, payment: p, notes };
  });

  let providerRefund;
  try {
    providerRefund = await provider.refundPayment(reserved.payment.provider_payment_id, {
      amount: reserved.amount,
      notes: { ...reserved.notes, gatpay_refund_id: reserved.publicId },
      ...(reserved.payment.linked_account_id && { reverse_all: 1 }),
    });
  } catch (err) {
    await pool.query("UPDATE refunds SET status = 'failed', failure_reason = ? WHERE id = ?", [err.message.slice(0, 250), reserved.id]);
    throw err;
  }

  await tx(async (conn) => {
    const status = mapStatus(providerRefund.status);
    await conn.query('UPDATE refunds SET provider_refund_id = ?, status = ? WHERE id = ?', [providerRefund.id, status, reserved.id]);
    const row = await loadRefund(conn, reserved.id);
    await enqueueEvent(conn, reserved.payment.merchant_id, 'refund.created', { refund: serialize.refund(row) });
    if (status === 'processed') await enqueueEvent(conn, reserved.payment.merchant_id, 'refund.processed', { refund: serialize.refund(row) });
  });

  await syncPayment(reserved.payment.provider_payment_id).catch((err) => console.error('[refunds] payment sync failed', err.message));
  return loadRefund(pool, reserved.id);
}

// Applies a refund entity from Razorpay (webhook or reconciliation).
async function syncRefund(entity) {
  const result = await tx(async (conn) => {
    let [[r]] = await conn.query('SELECT * FROM refunds WHERE provider_refund_id = ? FOR UPDATE', [entity.id]);
    if (!r && entity.notes?.gatpay_refund_id) {
      // The webhook can arrive before createRefund stores the Razorpay id.
      [[r]] = await conn.query('SELECT * FROM refunds WHERE public_id = ? FOR UPDATE', [entity.notes.gatpay_refund_id]);
      if (r) await conn.query('UPDATE refunds SET provider_refund_id = ? WHERE id = ?', [entity.id, r.id]);
    }
    if (!r) {
      // Refund made outside GatPay (e.g. in the Razorpay dashboard): record it.
      const [[p]] = await conn.query('SELECT * FROM payments WHERE provider_payment_id = ?', [entity.payment_id]);
      if (!p) return null;
      const [res] = await conn.query(
        'INSERT INTO refunds (public_id, merchant_id, payment_id, provider_refund_id, amount, currency, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [newId('rfnd'), p.merchant_id, p.id, entity.id, entity.amount, entity.currency, mapStatus(entity.status), JSON.stringify({})]
      );
      [[r]] = await conn.query('SELECT * FROM refunds WHERE id = ?', [res.insertId]);
      r.status = 'pending'; // treat as a transition so the merchant hears about it
    }

    const status = mapStatus(entity.status);
    if (status !== r.status && r.status !== 'processed') {
      await conn.query('UPDATE refunds SET status = ? WHERE id = ?', [status, r.id]);
      const row = await loadRefund(conn, r.id);
      if (status !== 'pending') await enqueueEvent(conn, r.merchant_id, `refund.${status}`, { refund: serialize.refund(row) });
    }
    return r.id;
  });
  if (result) await syncPayment(entity.payment_id);
  return result;
}

module.exports = { createRefund, syncRefund };
