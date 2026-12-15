// Receives webhooks from Razorpay. Mounted with express.raw() because the
// signature is computed over the exact bytes Razorpay sent.
const { pool } = require('../db');
const provider = require('../provider/razorpay');
const { sha256Hex } = require('../lib/crypto');
const { syncPayment } = require('../services/payments');
const { syncRefund } = require('../services/refunds');

async function processEvent(evt) {
  const paymentId = evt.payload?.payment?.entity?.id;
  switch (evt.event) {
    case 'payment.authorized':
    case 'payment.captured':
    case 'payment.failed':
    case 'order.paid':
      if (paymentId) await syncPayment(paymentId);
      break;
    case 'refund.created':
    case 'refund.processed':
    case 'refund.failed':
      if (evt.payload?.refund?.entity) await syncRefund(evt.payload.refund.entity);
      break;
    default:
      break; // Other events are stored but not acted on.
  }
}

async function razorpayWebhook(req, res) {
  const signature = req.get('x-razorpay-signature');
  const raw = req.body;
  if (!Buffer.isBuffer(raw) || !signature || !provider.verifyWebhookSignature(raw, signature)) {
    return res.status(400).json({ error: { code: 'BAD_SIGNATURE', description: 'Invalid webhook signature' } });
  }

  let evt;
  try {
    evt = JSON.parse(raw.toString('utf8'));
  } catch {
    return res.status(400).json({ error: { code: 'BAD_REQUEST_ERROR', description: 'Invalid JSON' } });
  }

  const eventId = req.get('x-razorpay-event-id') || `sha256:${sha256Hex(raw)}`;
  await pool.query(
    'INSERT IGNORE INTO provider_events (event_id, event, payload) VALUES (?, ?, ?)',
    [eventId, String(evt.event || 'unknown').slice(0, 64), raw.toString('utf8')]
  );
  const [[stored]] = await pool.query('SELECT processed_at FROM provider_events WHERE event_id = ?', [eventId]);
  if (stored.processed_at) return res.json({ status: 'duplicate' });

  try {
    await processEvent(evt);
    await pool.query('UPDATE provider_events SET processed_at = UTC_TIMESTAMP(), error = NULL WHERE event_id = ?', [eventId]);
  } catch (err) {
    console.error('[webhook] processing failed', eventId, err);
    await pool.query('UPDATE provider_events SET error = ? WHERE event_id = ?', [String(err.message).slice(0, 250), eventId]);
    // Non-2xx makes Razorpay retry later.
    return res.status(500).json({ error: { code: 'SERVER_ERROR', description: 'Processing failed' } });
  }
  res.json({ status: 'ok' });
}

module.exports = { razorpayWebhook };
