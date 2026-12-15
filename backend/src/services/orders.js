const { pool } = require('../db');
const config = require('../config');
const provider = require('../provider/razorpay');
const v = require('../lib/validate');
const { ApiError } = require('../lib/errors');
const { newId } = require('../lib/crypto');
const { ORDER_SELECT } = require('./queries');

function assertCanAcceptPayments(merchant) {
  if (merchant.status !== 'active') {
    throw new ApiError(403, 'MERCHANT_NOT_ACTIVE', 'This merchant account is not activated yet. Payments cannot be accepted until it is approved.');
  }
  if (config.mode === 'live' && config.requireLinkedAccountInLive && !merchant.linked_account_id) {
    throw new ApiError(403, 'SETTLEMENT_NOT_CONFIGURED', 'Live payments need a Razorpay linked account for settlement. Ask the platform admin to add one.');
  }
}

// merchant: a full merchants row.
async function createOrder(merchant, input) {
  assertCanAcceptPayments(merchant);

  const amount = v.amount(input.amount);
  const currency = v.currency(input.currency);
  const receipt = v.optString(input.receipt, 'receipt', 40);
  const description = v.optString(input.description, 'description', 255);
  const notes = v.notes(input.notes);
  const callbackUrl = v.url(input.callback_url, 'callback_url', { httpsOnly: config.mode === 'live' });
  const customer = input.customer || {};
  const customerName = v.optString(customer.name, 'customer.name', 120);
  const customerEmail = v.email(customer.email, 'customer.email');
  const customerContact = v.contact(customer.contact, 'customer.contact');

  const publicId = newId('order');
  const platformFee = Math.floor((amount * merchant.fee_bps) / 10_000);

  const providerParams = {
    amount,
    currency,
    receipt: publicId,
    notes: { gatpay_order_id: publicId, gatpay_merchant_id: merchant.public_id },
  };
  // Razorpay Route: the merchant's share goes straight to their linked account
  // when the payment is captured; the platform keeps the fee.
  if (merchant.linked_account_id) {
    providerParams.transfers = [{
      account: merchant.linked_account_id,
      amount: amount - platformFee,
      currency,
      notes: { gatpay_order_id: publicId },
      on_hold: 0,
    }];
  }

  const providerOrder = await provider.createOrder(providerParams);

  await pool.query(
    `INSERT INTO orders (public_id, merchant_id, mode, amount, currency, platform_fee, receipt, description, notes,
       callback_url, customer_name, customer_email, customer_contact, provider_order_id, linked_account_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [publicId, merchant.id, config.mode, amount, currency, platformFee, receipt, description, JSON.stringify(notes),
      callbackUrl, customerName, customerEmail, customerContact, providerOrder.id, merchant.linked_account_id || null]
  );

  const [[row]] = await pool.query(`${ORDER_SELECT} WHERE o.public_id = ?`, [publicId]);
  return row;
}

module.exports = { createOrder, assertCanAcceptPayments };
