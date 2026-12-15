const mysql = require('mysql2/promise');
const config = require('./config');

const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  timezone: 'Z',
  decimalNumbers: true,
  supportBigNumbers: true,
  allowPublicKeyRetrieval: true,
});

// Store and read every DATETIME in UTC.
pool.pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+00:00'");
});

async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

async function audit(conn, { actorUserId = null, merchantId = null, action, details = null }) {
  await conn.query(
    'INSERT INTO audit_logs (actor_user_id, merchant_id, action, details) VALUES (?, ?, ?, ?)',
    [actorUserId, merchantId, action, details ? JSON.stringify(details) : null]
  );
}

module.exports = { pool, tx, audit };
