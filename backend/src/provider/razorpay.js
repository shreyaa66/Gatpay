// Thin wrapper around the Razorpay SDK. Razorpay is the licensed payment
// aggregator: it collects card/UPI/netbanking data and moves the money.
// GatPay never sees card numbers.
const Razorpay = require('razorpay');
const config = require('../config');
const { ApiError } = require('../lib/errors');
const { hmacHex, safeEqual } = require('../lib/crypto');

let client = null;

function getClient() {
  if (!client) {
    client = new Razorpay({ key_id: config.razorpay.keyId, key_secret: config.razorpay.keySecret });
  }
  return client;
}

// Lets tests substitute a stand-in client.
function setClient(c) {
  client = c;
}

function toApiError(err) {
  if (err instanceof ApiError) return err;
  const description = err?.error?.description || err?.message || 'Payment provider request failed';
  const status = err?.statusCode;
  const e = new ApiError(status && status < 500 ? 400 : 502, 'GATEWAY_ERROR', description);
  e.providerStatus = status;
  e.providerCode = err?.error?.code;
  return e;
}

async function call(fn) {
  try {
    return await fn(getClient());
  } catch (err) {
    throw toApiError(err);
  }
}

module.exports = {
  setClient,
  createOrder: (params) => call((c) => c.orders.create(params)),
  fetchOrderPayments: (orderId) => call((c) => c.orders.fetchPayments(orderId)),
  fetchPayment: (paymentId) => call((c) => c.payments.fetch(paymentId)),
  capturePayment: (paymentId, amount, currency) => call((c) => c.payments.capture(paymentId, amount, currency)),
  refundPayment: (paymentId, params) => call((c) => c.payments.refund(paymentId, params)),
  fetchRefund: (refundId) => call((c) => c.refunds.fetch(refundId)),

  // Checkout handler signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret)
  verifyPaymentSignature(orderId, paymentId, signature) {
    return safeEqual(hmacHex(config.razorpay.keySecret, `${orderId}|${paymentId}`), signature);
  },

  // Webhook signature: HMAC_SHA256(raw_body, webhook_secret)
  verifyWebhookSignature(rawBody, signature) {
    return safeEqual(hmacHex(config.razorpay.webhookSecret, rawBody), signature);
  },
};
