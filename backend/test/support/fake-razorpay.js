// In-memory stand-in for the Razorpay SDK, used only by the test suite.
// It mimics the shapes and state changes of the real API closely enough to
// exercise GatPay's order -> payment -> capture -> refund flow.
function createFakeRazorpay() {
  const orders = new Map();
  const payments = new Map();
  const refunds = new Map();
  let seq = 0;
  const nextId = (prefix) => `${prefix}_T${String(++seq).padStart(13, '0')}`;
  const notFound = () => Object.assign(new Error('not found'), {
    statusCode: 400, error: { code: 'BAD_REQUEST_ERROR', description: 'The id provided does not exist' },
  });

  return {
    state: { orders, payments, refunds },
    calls: [],

    orders: {
      async create(params) {
        const o = { id: nextId('order'), entity: 'order', status: 'created', amount_paid: 0, ...params };
        orders.set(o.id, o);
        return { ...o };
      },
      async fetchPayments(orderId) {
        return { items: [...payments.values()].filter((p) => p.order_id === orderId).map((p) => ({ ...p })) };
      },
    },

    payments: {
      async fetch(id) {
        const p = payments.get(id);
        if (!p) throw notFound();
        return { ...p };
      },
      async capture(id, amount, currency) {
        const p = payments.get(id);
        if (!p) throw notFound();
        if (p.status !== 'authorized') {
          throw Object.assign(new Error('bad'), { statusCode: 400, error: { description: 'This payment has already been captured' } });
        }
        if (amount !== p.amount || currency !== p.currency) {
          throw Object.assign(new Error('bad'), { statusCode: 400, error: { description: 'Capture amount must be equal to the amount authorized' } });
        }
        Object.assign(p, { status: 'captured', captured: true, fee: Math.round(amount * 0.02), tax: Math.round(amount * 0.0036) });
        return { ...p };
      },
      async refund(id, params) {
        const p = payments.get(id);
        if (!p) throw notFound();
        const amount = params.amount ?? p.amount - p.amount_refunded;
        if (amount > p.amount - p.amount_refunded) {
          throw Object.assign(new Error('bad'), { statusCode: 400, error: { description: 'The refund amount is greater than the refundable amount' } });
        }
        const r = { id: nextId('rfnd'), entity: 'refund', payment_id: id, amount, currency: p.currency, status: 'processed', notes: params.notes || {} };
        refunds.set(r.id, r);
        p.amount_refunded += amount;
        p.refund_status = p.amount_refunded === p.amount ? 'full' : 'partial';
        if (p.refund_status === 'full') p.status = 'refunded';
        this._lastRefundParams = params;
        return { ...r };
      },
    },

    refunds: {
      async fetch(id) {
        const r = refunds.get(id);
        if (!r) throw notFound();
        return { ...r };
      },
    },

    // Test helper: a customer completes (or fails) a payment on an order.
    simulatePayment(orderId, { status = 'authorized', amount, method = 'upi' } = {}) {
      const o = orders.get(orderId);
      const p = {
        id: nextId('pay'),
        entity: 'payment',
        order_id: orderId,
        amount: amount ?? o.amount,
        currency: o.currency,
        status,
        method,
        vpa: method === 'upi' ? 'customer@okbank' : undefined,
        email: 'customer@example.com',
        contact: '+919999999999',
        amount_refunded: 0,
        refund_status: null,
        captured: false,
        fee: null,
        tax: null,
        error_code: status === 'failed' ? 'BAD_REQUEST_ERROR' : null,
        error_description: status === 'failed' ? 'Payment declined by the bank' : null,
      };
      payments.set(p.id, p);
      return { ...p };
    },
  };
}

module.exports = { createFakeRazorpay };
