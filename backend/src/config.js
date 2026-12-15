const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const env = process.env;

const config = {
  env: env.NODE_ENV || 'development',
  port: Number(env.PORT || 5000),
  // Public base URL of this backend; used to build hosted checkout links.
  publicUrl: (env.PUBLIC_URL || 'http://localhost:5000').replace(/\/$/, ''),
  trustProxy: Number(env.TRUST_PROXY || 0),
  jwtSecret: env.JWT_SECRET || '',
  // Offset used for day-based reports (India by default).
  reportTzOffset: env.REPORT_TZ_OFFSET || '+05:30',
  db: {
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER || 'root',
    password: env.DB_PASSWORD || '',
    database: env.DB_NAME || 'gatpay',
  },
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID || '',
    keySecret: env.RAZORPAY_KEY_SECRET || '',
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || '',
  },
  // In live mode, refuse to take payments for a merchant unless their money is
  // routed straight to their own Razorpay linked account (see README).
  requireLinkedAccountInLive: env.REQUIRE_LINKED_ACCOUNT_IN_LIVE !== 'false',
  workersEnabled: env.WORKERS_ENABLED !== 'false',
};

// The platform's mode follows the Razorpay key it is configured with.
config.mode = config.razorpay.keyId.startsWith('rzp_live_') ? 'live' : 'test';

function assertConfig() {
  const problems = [];
  if (config.jwtSecret.length < 32) problems.push('JWT_SECRET must be at least 32 characters');
  if (!/^rzp_(test|live)_/.test(config.razorpay.keyId)) problems.push('RAZORPAY_KEY_ID must be a Razorpay key (rzp_test_... or rzp_live_...)');
  if (!config.razorpay.keySecret) problems.push('RAZORPAY_KEY_SECRET is required');
  if (!config.razorpay.webhookSecret) problems.push('RAZORPAY_WEBHOOK_SECRET is required');
  if (config.mode === 'live' && !config.publicUrl.startsWith('https://')) problems.push('PUBLIC_URL must be https in live mode');
  if (problems.length) {
    throw new Error('Invalid configuration:\n - ' + problems.join('\n - '));
  }
}

module.exports = config;
module.exports.assertConfig = assertConfig;
