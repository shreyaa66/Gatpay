// Outbound webhooks to merchants. Events are written to webhook_deliveries in
// the same DB transaction as the state change (outbox), then a worker
// delivers them with retries and exponential backoff.
const { pool, tx } = require('../db');
const config = require('../config');
const { newId, hmacHex } = require('../lib/crypto');
const { assertPublicHost } = require('../lib/validate');

const MAX_ATTEMPTS = 10;
const TIMEOUT_MS = 10_000;

async function enqueueEvent(conn, merchantId, event, payload) {
  const [[m]] = await conn.query('SELECT webhook_url FROM merchants WHERE id = ?', [merchantId]);
  if (!m || !m.webhook_url) return null;
  const body = {
    id: newId('evt'),
    entity: 'event',
    event,
    created_at: Math.floor(Date.now() / 1000),
    payload,
  };
  await conn.query(
    `INSERT INTO webhook_deliveries (public_id, merchant_id, event, payload, next_attempt_at)
     VALUES (?, ?, ?, ?, UTC_TIMESTAMP())`,
    [body.id, merchantId, event, JSON.stringify(body)]
  );
  return body.id;
}

function backoffSeconds(attempts) {
  return Math.min(30 * 2 ** (attempts - 1), 6 * 3600); // 30s, 1m, 2m ... capped at 6h
}

async function attempt(row) {
  const body = JSON.stringify(row.payload);
  let statusCode = null;
  let error = null;
  try {
    if (config.mode === 'live') await assertPublicHost(row.webhook_url);
    const res = await fetch(row.webhook_url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': 'GatPay-Webhooks/1.0',
        'x-gatpay-event-id': row.payload.id,
        'x-gatpay-signature': hmacHex(row.webhook_secret, body),
      },
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    statusCode = res.status;
    if (res.ok) {
      await pool.query(
        `UPDATE webhook_deliveries SET status = 'delivered', attempts = attempts + 1, last_status_code = ?,
           last_error = NULL, delivered_at = UTC_TIMESTAMP() WHERE id = ?`,
        [statusCode, row.id]
      );
      return true;
    }
    error = `Endpoint responded with HTTP ${statusCode}`;
  } catch (err) {
    error = err.name === 'TimeoutError' ? `Timed out after ${TIMEOUT_MS / 1000}s` : String(err.message || err).slice(0, 250);
  }
  const attempts = row.attempts + 1;
  const failed = attempts >= MAX_ATTEMPTS;
  await pool.query(
    `UPDATE webhook_deliveries SET attempts = ?, status = ?, last_status_code = ?, last_error = ?,
       next_attempt_at = UTC_TIMESTAMP() + INTERVAL ? SECOND WHERE id = ?`,
    [attempts, failed ? 'failed' : 'pending', statusCode, error, backoffSeconds(attempts), row.id]
  );
  return false;
}

// Claims due deliveries (safe with several server instances) and sends them.
async function deliverDue(limit = 20) {
  const rows = await tx(async (conn) => {
    const [due] = await conn.query(
      `SELECT d.*, m.webhook_url, m.webhook_secret
       FROM webhook_deliveries d JOIN merchants m ON m.id = d.merchant_id
       WHERE d.status = 'pending' AND d.next_attempt_at <= UTC_TIMESTAMP()
       ORDER BY d.next_attempt_at LIMIT ?
       FOR UPDATE OF d SKIP LOCKED`,
      [limit]
    );
    if (due.length) {
      // Lease: nobody else picks these up for 2 minutes.
      await conn.query(
        'UPDATE webhook_deliveries SET next_attempt_at = UTC_TIMESTAMP() + INTERVAL 2 MINUTE WHERE id IN (?)',
        [due.map((d) => d.id)]
      );
    }
    return due;
  });
  let delivered = 0;
  for (const row of rows) {
    if (!row.webhook_url) {
      await pool.query("UPDATE webhook_deliveries SET status = 'failed', last_error = 'No webhook URL configured' WHERE id = ?", [row.id]);
      continue;
    }
    if (await attempt(row)) delivered++;
  }
  return { attempted: rows.length, delivered };
}

module.exports = { enqueueEvent, deliverDue, MAX_ATTEMPTS };
