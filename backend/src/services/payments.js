// Keeps our payment records in step with Razorpay. Every entry point (checkout
// callback, webhook, reconciliation job, manual "sync") re-fetches the payment
// from Razorpay and applies it here, so the logic is idempotent and never
// trusts data sent by a browser.
const { pool, tx } = require('../db');
const provider = require('../provider/razorpay');
const { newId } = require('../lib/crypto');
const { enqueueEvent } = require('./events');
const { PAYMENT_SELECT, ORDER_SELECT } = require('./queries');
const serialize = require('./serialize');

const RANK = { created: 0, authorized: 1, failed: 1, captured: 2, refunded: 3 };

function methodDetail(p) {
  switch (p.method) {
    case 'upi': return p.vpa || p.upi?.vpa || null;
    case 'card': return p.card ? `${p.card.network || 'Card'} •••• ${p.card.last4 || ''}`.trim() : null;
    case 'netbanking':
    case 'emi': return p.bank || null;
    case 'wallet': return p.wallet || null;
    default: return null;
  }
}

async function syncPayment(providerPaymentId) {
  let p = await provider.fetchPayment(providerPaymentId);

  const [[order]] = await pool.query('SELECT * FROM orders WHERE provider_order_id = ?', [p.order_id]);
  if (!order) return null; // Not a payment created through GatPay.

  const amountMatches = p.amount === order.amount && p.currency === order.currency;
  if (!amountMatches) {
    console.warn(`[payments] amount mismatch for ${p.id}: got ${p.amount} ${p.currency}, order ${order.public_id} expects ${order.amount} ${order.currency}`);
  }

  // Capture authorized payments. Razorpay refunds uncaptured payments automatically
  // after a few days, so a payment we refuse to capture is returned to the customer.
  if (p.status === 'authorized' && amountMatches) {
    try {
      p = await provider.capturePayment(p.id, p.amount, p.currency);
    } catch {
      p = await provider.fetchPayment(p.id); // e.g. already captured by a parallel request
    }
  }

  return tx(async (conn) => {
    const [[o]] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [order.id]);
    const [[existing]] = await conn.query('SELECT * FROM payments WHERE provider_payment_id = ? FOR UPDATE', [p.id]);

    const prevStatus = existing ? existing.status : null;
    let status = p.status;
    if (existing && RANK[status] < RANK[prevStatus]) status = prevStatus; // never move backwards
    const isCaptured = status === 'captured' || status === 'refunded';

    const fields = {
      status,
      method: p.method || null,
      method_detail: methodDetail(p),
      email: p.email || null,
      contact: p.contact || null,
      amount_refunded: p.amount_refunded || 0,
      refund_status: p.refund_status || null,
      provider_fee: p.fee ?? null,
      provider_tax: p.tax ?? null,
      platform_fee: isCaptured ? o.platform_fee : 0,
      error_code: p.error_code || null,
      error_description: p.error_description || null,
    };

    if (existing) {
      await conn.query(
        `UPDATE payments SET ?, captured_at = IF(? AND captured_at IS NULL, UTC_TIMESTAMP(), captured_at) WHERE id = ?`,
        [fields, isCaptured, existing.id]
      );
    } else {
      await conn.query(
        `INSERT INTO payments SET ?, captured_at = IF(?, UTC_TIMESTAMP(), NULL)`,
        [{
          ...fields,
          public_id: newId('pay'),
          merchant_id: o.merchant_id,
          order_id: o.id,
          provider_payment_id: p.id,
          amount: p.amount,
          currency: p.currency,
        }, isCaptured]
      );
    }

    let orderPaid = false;
    if (isCaptured && amountMatches && o.status !== 'paid') {
      await conn.query("UPDATE orders SET status = 'paid', amount_paid = ? WHERE id = ?", [p.amount, o.id]);
      orderPaid = true;
    } else if (o.status === 'created') {
      await conn.query("UPDATE orders SET status = 'attempted' WHERE id = ?", [o.id]);
    }

    const [[row]] = await conn.query(`${PAYMENT_SELECT} WHERE p.provider_payment_id = ?`, [p.id]);
    const paymentJson = serialize.payment(row);

    if (status !== prevStatus) {
      if (status === 'captured') await enqueueEvent(conn, o.merchant_id, 'payment.captured', { payment: paymentJson });
      if (status === 'failed') await enqueueEvent(conn, o.merchant_id, 'payment.failed', { payment: paymentJson });
    }
    if (orderPaid) {
      const [[orderRow]] = await conn.query(`${ORDER_SELECT} WHERE o.id = ?`, [o.id]);
      await enqueueEvent(conn, o.merchant_id, 'order.paid', { order: serialize.order(orderRow), payment: paymentJson });
    }
    return row;
  });
}

// Safety net for missed webhooks (e.g. local development, outages):
// re-check recent unpaid orders and pending refunds with Razorpay.
async function reconcile({ limit = 50 } = {}) {
  const [orders] = await pool.query(
    `SELECT provider_order_id FROM orders
     WHERE status IN ('created', 'attempted') AND created_at >= UTC_TIMESTAMP() - INTERVAL 1 DAY
     ORDER BY updated_at LIMIT ?`,
    [limit]
  );
  let synced = 0;
  for (const o of orders) {
    try {
      const { items = [] } = await provider.fetchOrderPayments(o.provider_order_id);
      for (const item of items) {
        await syncPayment(item.id);
        synced++;
      }
      await pool.query('UPDATE orders SET updated_at = UTC_TIMESTAMP() WHERE provider_order_id = ?', [o.provider_order_id]);
    } catch (err) {
      console.error('[reconcile] order', o.provider_order_id, err.message);
    }
  }
  return { orders: orders.length, payments: synced };
}

module.exports = { syncPayment, reconcile };
