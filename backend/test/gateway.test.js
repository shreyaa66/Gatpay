// End-to-end tests against a real MySQL database (DB_NAME=gatpay_test by
// default, dropped and recreated on every run) with Razorpay replaced by an
// in-memory fake. Run with: npm test
process.env.DB_NAME = process.env.TEST_DB_NAME || 'gatpay_test';
process.env.JWT_SECRET = 'test-jwt-secret-that-is-long-enough-1234567890';
process.env.RAZORPAY_KEY_ID = 'rzp_test_FAKEKEY0000001';
process.env.RAZORPAY_KEY_SECRET = 'fake_key_secret';
process.env.RAZORPAY_WEBHOOK_SECRET = 'fake_webhook_secret';
process.env.WORKERS_ENABLED = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const { migrate } = require('../scripts/migrate');
const { createFakeRazorpay } = require('./support/fake-razorpay');

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const basic = (id, secret) => 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64');

let app, pool, provider, fake, events;
let merchantAgent, adminAgent, merchantB;
let key, receiver;
const received = [];

test.before(async () => {
  await migrate({ database: process.env.DB_NAME, fresh: true, quiet: true });
  ({ pool } = require('../src/db'));
  provider = require('../src/provider/razorpay');
  events = require('../src/services/events');
  fake = createFakeRazorpay();
  provider.setClient(fake);
  app = require('../src/app').createApp();
  merchantAgent = request.agent(app);
  adminAgent = request.agent(app);

  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.writeHead(200).end('ok');
    });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
});

test.after(async () => {
  receiver?.close();
  await pool?.end();
});

async function newCheckoutOrder(amount = 50000) {
  const res = await request(app).post('/v1/orders').set('Authorization', basic(key.key_id, key.key_secret))
    .send({ amount, receipt: 'inv_' + amount, description: 'Test order' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const checkout = await request(app).get(`/api/checkout/orders/${res.body.id}`);
  return { order: res.body, rzpOrderId: checkout.body.razorpay.order_id };
}

function signedWebhook(evt, eventId) {
  const raw = JSON.stringify(evt);
  return request(app).post('/webhooks/razorpay')
    .set('content-type', 'application/json')
    .set('x-razorpay-signature', hmac('fake_webhook_secret', raw))
    .set('x-razorpay-event-id', eventId)
    .send(raw);
}

test('merchant signs up and starts as pending', async () => {
  const res = await merchantAgent.post('/api/auth/signup').send({
    name: 'Asha Rao', business_name: 'Asha Books', email: 'asha@example.com', mobile: '+919876543210', password: 'correct-horse-1',
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const me = await merchantAgent.get('/api/auth/me');
  assert.equal(me.body.merchant.status, 'pending');
  assert.equal(me.body.platform.mode, 'test');

  const dup = await request(app).post('/api/auth/signup').send({
    name: 'X', business_name: 'X', email: 'asha@example.com', password: 'another-pass-1',
  });
  assert.equal(dup.status, 409);
});

test('pending merchants cannot take payments or create keys', async () => {
  const order = await merchantAgent.post('/api/orders').send({ amount_rupees: 10 });
  assert.equal(order.status, 403);
  assert.equal(order.body.error.code, 'MERCHANT_NOT_ACTIVE');
  const k = await merchantAgent.post('/api/keys').send({});
  assert.equal(k.status, 403);
});

test('login, session and CSRF guards', async () => {
  const bad = await request(app).post('/api/auth/login').send({ email: 'asha@example.com', password: 'wrong-password' });
  assert.equal(bad.status, 401);
  const unauth = await request(app).get('/api/payments');
  assert.equal(unauth.status, 401);
  const form = await merchantAgent.post('/api/keys').type('form').send('x=1');
  assert.equal(form.status, 415);
});

test('admin activates the merchant; merchants cannot use admin routes', async () => {
  const hash = await bcrypt.hash('admin-password-1', 4);
  await pool.query("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@example.com', ?, 'admin')", [hash]);
  const login = await adminAgent.post('/api/auth/login').send({ email: 'admin@example.com', password: 'admin-password-1' });
  assert.equal(login.status, 200);

  const list = await adminAgent.get('/api/admin/merchants');
  assert.equal(list.status, 200);
  const asha = list.body.items.find((m) => m.email === 'asha@example.com');
  const act = await adminAgent.patch(`/api/admin/merchants/${asha.id}`).send({ status: 'active' });
  assert.equal(act.status, 200);
  assert.equal(act.body.status, 'active');

  const badAcc = await adminAgent.patch(`/api/admin/merchants/${asha.id}`).send({ linked_account_id: 'nope' });
  assert.equal(badAcc.status, 400);

  const forbidden = await merchantAgent.get('/api/admin/merchants');
  assert.equal(forbidden.status, 403);
});

test('API keys: secret shown once, Basic auth enforced', async () => {
  const res = await merchantAgent.post('/api/keys').send({});
  assert.equal(res.status, 201);
  assert.match(res.body.key_id, /^gp_test_/);
  key = res.body;

  const listed = await merchantAgent.get('/api/keys');
  assert.equal(listed.body.items.length, 1);
  assert.equal(listed.body.items[0].key_secret, undefined);

  assert.equal((await request(app).post('/v1/orders').send({ amount: 1000 })).status, 401);
  assert.equal((await request(app).get('/v1/payments').set('Authorization', basic(key.key_id, 'wrong'))).status, 401);
});

test('order validation', async () => {
  const auth = basic(key.key_id, key.key_secret);
  for (const amount of [99, 150.5, '500', undefined]) {
    const res = await request(app).post('/v1/orders').set('Authorization', auth).send({ amount });
    assert.equal(res.status, 400, `amount ${amount}`);
  }
  const cur = await request(app).post('/v1/orders').set('Authorization', auth).send({ amount: 1000, currency: 'USD' });
  assert.equal(cur.status, 400);
});

test('checkout: signature verified, payment captured, merchant notified', async () => {
  const set = await merchantAgent.put('/api/settings/webhook').send({ url: `http://127.0.0.1:${receiver.address().port}/hooks` });
  assert.equal(set.status, 200);

  const { order, rzpOrderId } = await newCheckoutOrder(50000);
  assert.equal(order.status, 'created');
  assert.match(order.checkout_url, /\/pay\/order_/);
  assert.equal(fake.state.orders.get(rzpOrderId).amount, 50000);

  const p = fake.simulatePayment(rzpOrderId);

  const forged = await request(app).post(`/api/checkout/orders/${order.id}/verify`).send({
    razorpay_order_id: rzpOrderId, razorpay_payment_id: p.id, razorpay_signature: 'deadbeef',
  });
  assert.equal(forged.status, 400);
  assert.equal(fake.state.payments.get(p.id).status, 'authorized');

  const ok = await request(app).post(`/api/checkout/orders/${order.id}/verify`).send({
    razorpay_order_id: rzpOrderId, razorpay_payment_id: p.id, razorpay_signature: hmac('fake_key_secret', `${rzpOrderId}|${p.id}`),
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.order_status, 'paid');
  assert.equal(ok.body.payment_status, 'captured');
  assert.equal(fake.state.payments.get(p.id).status, 'captured');

  const fetched = await request(app).get(`/v1/orders/${order.id}`).set('Authorization', basic(key.key_id, key.key_secret));
  assert.equal(fetched.body.status, 'paid');
  assert.equal(fetched.body.amount_due, 0);

  const pay = await request(app).get(`/v1/payments/${ok.body.payment_id}`).set('Authorization', basic(key.key_id, key.key_secret));
  assert.equal(pay.body.status, 'captured');
  assert.equal(pay.body.fee, 1000); // default 2% platform fee
  assert.equal(pay.body.method_detail, 'customer@okbank');

  // Replaying verify is harmless.
  const again = await request(app).post(`/api/checkout/orders/${order.id}/verify`).send({
    razorpay_order_id: rzpOrderId, razorpay_payment_id: p.id, razorpay_signature: hmac('fake_key_secret', `${rzpOrderId}|${p.id}`),
  });
  assert.equal(again.body.order_status, 'paid');

  const result = await events.deliverDue();
  assert.equal(result.delivered, 2);
  const [settings] = [(await merchantAgent.get('/api/settings')).body];
  const kinds = received.map((r) => JSON.parse(r.body).event).sort();
  assert.deepEqual(kinds, ['order.paid', 'payment.captured']);
  for (const r of received) {
    assert.equal(r.headers['x-gatpay-signature'], hmac(settings.webhook.secret, r.body));
  }
});

test('Razorpay webhooks: signature, failure handling, idempotency', async () => {
  const { order, rzpOrderId } = await newCheckoutOrder(20000);
  const p = fake.simulatePayment(rzpOrderId, { status: 'failed' });
  const evt = { event: 'payment.failed', payload: { payment: { entity: { id: p.id } } } };

  const bad = await request(app).post('/webhooks/razorpay').set('content-type', 'application/json')
    .set('x-razorpay-signature', 'nope').send(JSON.stringify(evt));
  assert.equal(bad.status, 400);

  const ok = await signedWebhook(evt, 'evt_failed_1');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, 'ok');
  const dup = await signedWebhook(evt, 'evt_failed_1');
  assert.equal(dup.body.status, 'duplicate');

  const list = await merchantAgent.get('/api/payments?status=failed');
  assert.equal(list.body.total, 1);
  assert.equal(list.body.items[0].error_description, 'Payment declined by the bank');
  const o = await request(app).get(`/v1/orders/${order.id}`).set('Authorization', basic(key.key_id, key.key_secret));
  assert.equal(o.body.status, 'attempted');

  // A captured webhook for a payment the browser never confirmed still completes the order.
  const p2 = fake.simulatePayment(rzpOrderId);
  const cap = await signedWebhook({ event: 'payment.authorized', payload: { payment: { entity: { id: p2.id } } } }, 'evt_auth_2');
  assert.equal(cap.status, 200);
  const o2 = await request(app).get(`/v1/orders/${order.id}`).set('Authorization', basic(key.key_id, key.key_secret));
  assert.equal(o2.body.status, 'paid');
});

test('payments whose amount differs from the order are not captured', async () => {
  const { order, rzpOrderId } = await newCheckoutOrder(30000);
  const p = fake.simulatePayment(rzpOrderId, { amount: 100 });
  const res = await request(app).post(`/api/checkout/orders/${order.id}/verify`).send({
    razorpay_order_id: rzpOrderId, razorpay_payment_id: p.id, razorpay_signature: hmac('fake_key_secret', `${rzpOrderId}|${p.id}`),
  });
  assert.equal(res.body.order_status, 'attempted');
  assert.equal(fake.state.payments.get(p.id).status, 'authorized');
});

test('refunds: partial, over-refund rejected, full', async () => {
  const auth = basic(key.key_id, key.key_secret);
  const { order, rzpOrderId } = await newCheckoutOrder(40000);
  const p = fake.simulatePayment(rzpOrderId);
  const v = await request(app).post(`/api/checkout/orders/${order.id}/verify`).send({
    razorpay_order_id: rzpOrderId, razorpay_payment_id: p.id, razorpay_signature: hmac('fake_key_secret', `${rzpOrderId}|${p.id}`),
  });
  const payId = v.body.payment_id;

  const partial = await request(app).post(`/v1/payments/${payId}/refund`).set('Authorization', auth).send({ amount: 10000 });
  assert.equal(partial.status, 201, JSON.stringify(partial.body));
  assert.equal(partial.body.status, 'processed');

  const over = await request(app).post(`/v1/payments/${payId}/refund`).set('Authorization', auth).send({ amount: 30001 });
  assert.equal(over.status, 400);

  const rest = await merchantAgent.post(`/api/payments/${payId}/refund`).send({ reason: 'Customer request' });
  assert.equal(rest.status, 201, JSON.stringify(rest.body));
  assert.equal(rest.body.amount, 30000);

  const detail = await merchantAgent.get(`/api/payments/${payId}`);
  assert.equal(detail.body.payment.status, 'refunded');
  assert.equal(detail.body.payment.amount_refunded, 40000);
  assert.equal(detail.body.refunds.length, 2);

  const none = await request(app).post(`/v1/payments/${payId}/refund`).set('Authorization', auth).send({});
  assert.equal(none.status, 400);

  // A refund.processed webhook for a refund we already know changes nothing.
  const [rid] = [...fake.state.refunds.keys()];
  const wh = await signedWebhook({ event: 'refund.processed', payload: { refund: { entity: fake.state.refunds.get(rid) } } }, 'evt_rfnd_1');
  assert.equal(wh.status, 200);
  const refunds = await merchantAgent.get('/api/refunds');
  assert.equal(refunds.body.total, 2);
});

test('merchants are isolated from each other', async () => {
  const created = await adminAgent.post('/api/admin/merchants').send({
    name: 'Bilal', business_name: 'Bilal Bikes', email: 'bilal@example.com', password: 'bilal-password-1',
  });
  assert.equal(created.status, 201);
  merchantB = request.agent(app);
  await merchantB.post('/api/auth/login').send({ email: 'bilal@example.com', password: 'bilal-password-1' });
  const keyB = (await merchantB.post('/api/keys').send({})).body;

  const aPayments = await merchantAgent.get('/api/payments');
  const someId = aPayments.body.items[0].id;

  assert.equal((await request(app).get(`/v1/payments/${someId}`).set('Authorization', basic(keyB.key_id, keyB.key_secret))).status, 404);
  assert.equal((await merchantB.get(`/api/payments/${someId}`)).status, 404);
  assert.equal((await merchantB.post(`/api/payments/${someId}/refund`).send({})).status, 404);
  assert.equal((await merchantB.get('/api/payments')).body.total, 0);

  const adminView = await adminAgent.get('/api/payments');
  assert.equal(adminView.body.total, aPayments.body.total);
});

test('dashboard summary and revoked keys', async () => {
  const s = await merchantAgent.get('/api/summary?days=7');
  assert.equal(s.status, 200);
  assert.equal(s.body.totals.captured_count, 3);
  assert.equal(s.body.totals.captured_volume, 50000 + 20000 + 40000);
  assert.equal(s.body.totals.failed_count, 1);
  assert.ok(s.body.daily.length >= 1);

  const admin = await adminAgent.get('/api/summary');
  assert.equal(admin.body.merchants.total, 2);

  const revoke = await merchantAgent.delete(`/api/keys/${key.key_id}`);
  assert.equal(revoke.status, 200);
  assert.equal((await request(app).get('/v1/payments').set('Authorization', basic(key.key_id, key.key_secret))).status, 401);
});

test('suspended merchants are locked out', async () => {
  const list = await adminAgent.get('/api/admin/merchants?q=bilal');
  await adminAgent.patch(`/api/admin/merchants/${list.body.items[0].id}`).send({ status: 'suspended' });
  assert.equal((await merchantB.get('/api/payments')).status, 403);
});
