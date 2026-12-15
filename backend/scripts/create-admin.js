// Creates (or resets the password of) a platform admin.
// Usage: npm run create-admin -- admin@example.com "Strong Password" "Admin Name"
const bcrypt = require('bcryptjs');
const { pool } = require('../src/db');

async function main() {
  const [email, password, name = 'Platform Admin'] = process.argv.slice(2);
  if (!email || !password) {
    console.error('Usage: npm run create-admin -- <email> <password> [name]');
    process.exit(1);
  }
  if (password.length < 8) {
    console.error('Password must be at least 8 characters.');
    process.exit(1);
  }
  const hash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')
     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = 'admin', merchant_id = NULL`,
    [name, email.toLowerCase(), hash]
  );
  console.log(`Admin ${email.toLowerCase()} is ready. Log in to the dashboard with it.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
