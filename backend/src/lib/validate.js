const net = require('net');
const dns = require('dns').promises;
const { badRequest } = require('./errors');

const MIN_AMOUNT = 100; // ₹1, Razorpay's minimum
const MAX_AMOUNT = 1_00_00_000_00; // ₹1 crore
const SUPPORTED_CURRENCIES = ['INR'];

function amount(value, field = 'amount') {
  if (!Number.isInteger(value)) throw badRequest(`${field} must be an integer in paise (e.g. 50000 for ₹500)`, field);
  if (value < MIN_AMOUNT) throw badRequest(`${field} must be at least ${MIN_AMOUNT} paise`, field);
  if (value > MAX_AMOUNT) throw badRequest(`${field} exceeds the maximum allowed`, field);
  return value;
}

function currency(value) {
  const c = value == null ? 'INR' : String(value).toUpperCase();
  if (!SUPPORTED_CURRENCIES.includes(c)) throw badRequest(`currency must be one of ${SUPPORTED_CURRENCIES.join(', ')}`, 'currency');
  return c;
}

function optString(value, field, max) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw badRequest(`${field} must be a string`, field);
  const v = value.trim();
  if (v.length > max) throw badRequest(`${field} must be at most ${max} characters`, field);
  return v || null;
}

function reqString(value, field, max) {
  const v = optString(value, field, max);
  if (!v) throw badRequest(`${field} is required`, field);
  return v;
}

function email(value, field = 'email', { required = false } = {}) {
  const v = required ? reqString(value, field, 190) : optString(value, field, 190);
  if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw badRequest(`${field} is not a valid email`, field);
  return v ? v.toLowerCase() : null;
}

function contact(value, field = 'contact') {
  const v = optString(value, field, 20);
  if (v && !/^\+?[0-9]{8,15}$/.test(v)) throw badRequest(`${field} must be 8-15 digits, optionally starting with +`, field);
  return v;
}

function password(value, field = 'password') {
  if (typeof value !== 'string' || value.length < 8) throw badRequest('Password must be at least 8 characters', field);
  if (value.length > 72) throw badRequest('Password must be at most 72 characters', field);
  return value;
}

function notes(value) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw badRequest('notes must be an object', 'notes');
  const keys = Object.keys(value);
  if (keys.length > 15) throw badRequest('notes can have at most 15 keys', 'notes');
  const out = {};
  for (const k of keys) {
    if (k.length > 40) throw badRequest('notes keys must be at most 40 characters', 'notes');
    const v = value[k];
    if (!['string', 'number', 'boolean'].includes(typeof v)) throw badRequest('notes values must be strings or numbers', 'notes');
    const s = String(v);
    if (s.length > 256) throw badRequest('notes values must be at most 256 characters', 'notes');
    out[k] = s;
  }
  return out;
}

function url(value, field, { httpsOnly = false } = {}) {
  const v = optString(value, field, 500);
  if (!v) return null;
  let u;
  try { u = new URL(v); } catch { throw badRequest(`${field} must be a valid URL`, field); }
  if (!['http:', 'https:'].includes(u.protocol)) throw badRequest(`${field} must be http or https`, field);
  if (httpsOnly && u.protocol !== 'https:') throw badRequest(`${field} must use https`, field);
  if (u.username || u.password) throw badRequest(`${field} must not contain credentials`, field);
  return u.toString();
}

function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

// Stops merchants from pointing webhooks at our own internal network.
async function assertPublicHost(urlString) {
  const { hostname } = new URL(urlString);
  const host = hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw badRequest('URL must point to a public internet address', 'url');
  }
}

function pagination(query, { defaultCount = 10, maxCount = 100 } = {}) {
  const count = Math.min(Math.max(parseInt(query.count, 10) || defaultCount, 1), maxCount);
  const skip = Math.max(parseInt(query.skip, 10) || 0, 0);
  return { count, skip };
}

function date(value, field) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw badRequest(`${field} must be YYYY-MM-DD`, field);
  return value;
}

module.exports = {
  amount, currency, optString, reqString, email, contact, password, notes, url,
  assertPublicHost, isPrivateAddress, pagination, date, MIN_AMOUNT,
};
