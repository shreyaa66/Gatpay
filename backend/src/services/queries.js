// Shared SELECTs that join in the public ids the API exposes.

const PAYMENT_SELECT = `
  SELECT p.*, o.public_id AS order_public_id, m.business_name AS merchant_name
  FROM payments p
  JOIN orders o ON o.id = p.order_id
  JOIN merchants m ON m.id = p.merchant_id`;

const ORDER_SELECT = `
  SELECT o.*, m.business_name AS merchant_name
  FROM orders o
  JOIN merchants m ON m.id = o.merchant_id`;

const REFUND_SELECT = `
  SELECT r.*, p.public_id AS payment_public_id, m.business_name AS merchant_name
  FROM refunds r
  JOIN payments p ON p.id = r.payment_id
  JOIN merchants m ON m.id = r.merchant_id`;

// Restrict a query to one merchant, or to all of them when merchantId is null (admin).
function scope(merchantId, alias) {
  return merchantId == null ? ['1=1', []] : [`${alias}.merchant_id = ?`, [merchantId]];
}

module.exports = { PAYMENT_SELECT, ORDER_SELECT, REFUND_SELECT, scope };
