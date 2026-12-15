(function () {
  'use strict';

  var orderId = decodeURIComponent(location.pathname.split('/').filter(Boolean).pop() || '');
  var $ = function (id) { return document.getElementById(id); };
  var payBtn = $('pay');
  var data = null;

  function money(paise, currency) {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR' }).format(paise / 100);
  }

  function show(text, kind) {
    var el = $('message');
    el.textContent = text;
    el.className = 'message ' + (kind || '');
    el.hidden = !text;
  }

  function api(path, options) {
    return fetch('/api/checkout/orders/' + encodeURIComponent(orderId) + path, options).then(function (res) {
      return res.json().then(function (body) {
        if (!res.ok) throw new Error((body.error && body.error.description) || 'Request failed');
        return body;
      });
    });
  }

  function markPaid(redirectUrl) {
    payBtn.disabled = true;
    payBtn.textContent = 'Paid';
    show('Payment successful. Thank you!', 'ok');
    if (redirectUrl) {
      show('Payment successful. Taking you back to ' + data.merchant.name + '…', 'ok');
      setTimeout(function () { location.href = redirectUrl; }, 1500);
    }
  }

  function verify(response) {
    payBtn.disabled = true;
    payBtn.textContent = 'Confirming…';
    show('Confirming your payment, please don’t close this page.', '');
    return api('/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(response),
    }).then(function (result) {
      if (result.order_status === 'paid') return markPaid(result.redirect_url);
      payBtn.disabled = false;
      payBtn.textContent = 'Try again';
      show('Your bank has not confirmed the payment yet (status: ' + (result.payment_status || 'unknown') + '). If money left your account it will be confirmed shortly or refunded automatically.', 'err');
    }).catch(function (err) {
      payBtn.disabled = false;
      payBtn.textContent = 'Try again';
      show(err.message, 'err');
    });
  }

  function open() {
    if (typeof window.Razorpay !== 'function') {
      show('Could not load the secure payment window. Check your connection and reload.', 'err');
      return;
    }
    show('', '');
    var prefill = {};
    ['name', 'email', 'contact'].forEach(function (k) { if (data.prefill[k]) prefill[k] = data.prefill[k]; });

    var rzp = new window.Razorpay({
      key: data.razorpay.key_id,
      order_id: data.razorpay.order_id,
      amount: data.order.amount,
      currency: data.order.currency,
      name: data.merchant.name,
      description: data.order.description || undefined,
      prefill: prefill,
      notes: { gatpay_order_id: data.order.id },
      theme: { color: '#2952cc' },
      handler: verify,
      modal: { ondismiss: function () { payBtn.disabled = false; } },
    });
    rzp.on('payment.failed', function (resp) {
      var e = resp && resp.error ? resp.error : {};
      show((e.description || 'Payment failed') + (e.reason ? ' (' + e.reason.replace(/_/g, ' ') + ')' : '') + '. You can try again.', 'err');
    });
    payBtn.disabled = true;
    rzp.open();
  }

  payBtn.addEventListener('click', open);

  api('', {}).then(function (d) {
    data = d;
    document.title = 'Pay ' + d.merchant.name + ' · GatPay';
    $('merchant').textContent = d.merchant.name;
    $('description').textContent = d.order.description || '';
    $('amount').textContent = money(d.order.amount, d.order.currency);
    $('receipt').textContent = d.order.receipt ? 'Reference: ' + d.order.receipt : '';
    $('order-id').textContent = d.order.id;
    $('mode-badge').hidden = d.mode !== 'test';
    payBtn.textContent = 'Pay ' + money(d.order.amount, d.order.currency);

    if (d.order.status === 'paid') return markPaid(d.redirect_url);
    if (!d.merchant.accepting_payments) return show('This merchant is not accepting payments right now.', 'err');
    payBtn.disabled = false;
  }).catch(function (err) {
    $('merchant').textContent = 'Payment link unavailable';
    show(err.message, 'err');
  });
})();
