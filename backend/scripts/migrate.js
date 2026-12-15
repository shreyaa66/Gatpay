// Creates the database (if needed) and all tables. Safe to run repeatedly.
// Usage: npm run migrate            (uses DB_NAME from .env)
//        npm run migrate -- --fresh  (drops and recreates the database: DESTROYS DATA)
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const config = require('../src/config');

async function migrate({ database = config.db.database, fresh = false, quiet = false } = {}) {
  if (!/^[A-Za-z0-9_]+$/.test(database)) throw new Error(`Invalid database name: ${database}`);
  const conn = await mysql.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    multipleStatements: true,
    allowPublicKeyRetrieval: true,
  });
  try {
    if (fresh) await conn.query(`DROP DATABASE IF EXISTS \`${database}\``);
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.query(`USE \`${database}\``);
    await conn.query(fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8'));
    if (!quiet) console.log(`Database "${database}" is up to date.`);
  } finally {
    await conn.end();
  }
}

if (require.main === module) {
  migrate({ fresh: process.argv.includes('--fresh') }).catch((err) => {
    console.error('Migration failed:', err.message);
    process.exit(1);
  });
}

module.exports = { migrate };
