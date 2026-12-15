const config = require('../config');

const ts = (d) => (d ? Math.floor(new Date(d).getTime() / 1000) : null);

function order(row) {
  return {
    id: row.public_id,
    entity: 'order',
    amount: row.amount,
    amount_paid: row.amount_paid,
    amount_due: row.amount - row.amount_paid,
    currency: row.currency,
    receipt: row.receipt,
    description: row.description,
    status: row.status,
    notes: row.notes || {},
    callback_url: row.callback_url,
    checkout_url: `${config.publicUrl}/pay/${row.public_id}`,
    mode: row.mode,
    created_at: ts(row.created_at),
    ...(row.merchant_name !== undefined && { merchant_name: row.merchant_name }),
  };
}

function payment(row) {
  return {
    id: row.public_id,
    entity: 'payment',
    order_id: row.order_public_id,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    captured: row.status === 'captured' || row.status === 'refunded',
    method: row.method,
    method_detail: row.method_detail,
    email: row.email,
    contact: row.contact,
    amount_refunded: row.amount_refunded,
    refund_status: row.refund_status,
    fee: row.platform_fee,
    error_code: row.error_code,
    error_description: row.error_description,
    gateway_reference: row.provider_payment_id,
    created_at: ts(row.created_at),
    captured_at: ts(row.captured_at),
    ...(row.merchant_name !== undefined && { merchant_name: row.merchant_name }),
  };
}

function refund(row) {
  return {
    id: row.public_id,
    entity: 'refund',
    payment_id: row.payment_public_id,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    notes: row.notes || {},
    failure_reason: row.failure_reason,
    created_at: ts(row.created_at),
    ...(row.merchant_name !== undefined && { merchant_name: row.merchant_name }),
  };
}

function merchant(row) {
  return {
    id: row.public_id,
    name: row.name,
    business_name: row.business_name,
    email: row.email,
    mobile: row.mobile,
    status: row.status,
    fee_bps: row.fee_bps,
    linked_account_id: row.linked_account_id,
    created_at: ts(row.created_at),
  };
}

module.exports = { ts, order, payment, refund, merchant };
