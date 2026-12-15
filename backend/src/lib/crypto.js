const crypto = require('crypto');

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function randomString(length) {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return out;
}

// Razorpay-style ids: pay_Nf3k..., order_..., rfnd_...
const newId = (prefix) => `${prefix}_${randomString(14)}`;

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmacHex = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

module.exports = { randomString, newId, sha256Hex, hmacHex, safeEqual };
