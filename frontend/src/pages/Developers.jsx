import { useEffect, useState } from 'react';
import { api, useApi } from '../api';
import { useAuth } from '../auth';
import { dateTime } from '../format';
import { Alert, Badge, CopyButton, Empty, Field, Loading, Modal, PageHeader, Pagination, useAction } from '../components/ui';

function ApiKeys({ active }) {
  const { data, error, reload } = useApi('/api/keys');
  const [newKey, setNewKey] = useState(null);
  const action = useAction();

  const create = () => action.run(async () => {
    setNewKey(await api('/api/keys', { method: 'POST' }));
    reload();
  });
  const revoke = (keyId) => {
    if (!window.confirm(`Revoke ${keyId}? Any integration using it stops working immediately.`)) return;
    action.run(async () => {
      await api(`/api/keys/${keyId}`, { method: 'DELETE' });
      reload();
    });
  };

  return (
    <section className="card">
      <div className="row space">
        <div>
          <h2>API keys</h2>
          <p className="muted small">Authenticate server-to-server calls with HTTP Basic auth: key ID as the username, secret as the password.</p>
        </div>
        <button className="btn btn-primary" onClick={create} disabled={!active || action.busy}>Generate key</button>
      </div>
      {!active && <Alert kind="warn">Keys become available once your account is activated.</Alert>}
      <Alert kind="err">{error?.message || action.error}</Alert>
      {!data ? <Loading /> : data.items.length === 0 ? <Empty title="No keys yet" /> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Key ID</th><th>Mode</th><th>Created</th><th>Last used</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.items.map((k) => (
                <tr key={k.key_id}>
                  <td className="mono">{k.key_id}</td>
                  <td><Badge value={k.mode} /></td>
                  <td className="muted">{dateTime(k.created_at)}</td>
                  <td className="muted">{k.last_used_at ? dateTime(k.last_used_at) : 'Never'}</td>
                  <td>{k.revoked_at ? <Badge value="failed" label="Revoked" /> : <Badge value="active" />}</td>
                  <td>{!k.revoked_at && <button className="btn btn-sm btn-ghost danger-text" onClick={() => revoke(k.key_id)}>Revoke</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {newKey && (
        <Modal title="Your new API key" onClose={() => setNewKey(null)}>
          <div className="stack">
            <Alert kind="warn">Copy the secret now and store it in your server's environment variables. It will not be shown again.</Alert>
            <Field label="Key ID"><div className="code-row"><code>{newKey.key_id}</code><CopyButton text={newKey.key_id} /></div></Field>
            <Field label="Key secret"><div className="code-row"><code>{newKey.key_secret}</code><CopyButton text={newKey.key_secret} /></div></Field>
            <button className="btn btn-primary" onClick={() => setNewKey(null)}>I've saved it</button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function Webhooks() {
  const settings = useApi('/api/settings');
  const [deliveryPage, setDeliveryPage] = useState(1);
  const deliveries = useApi(`/api/webhook-deliveries?page=${deliveryPage}&limit=10`);
  const [url, setUrl] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [notice, setNotice] = useState('');
  const action = useAction();

  useEffect(() => {
    if (settings.data) setUrl(settings.data.webhook.url || '');
  }, [settings.data]);

  const save = (e) => {
    e.preventDefault();
    action.run(async () => {
      await api('/api/settings/webhook', { method: 'PUT', body: { url } });
      setNotice(url ? 'Webhook URL saved.' : 'Webhooks turned off.');
      settings.reload();
    });
  };
  const rotate = () => {
    if (!window.confirm('Rotate the signing secret? Update your server with the new secret straight away, or it will reject events.')) return;
    action.run(async () => {
      await api('/api/settings/webhook/rotate', { method: 'POST' });
      setShowSecret(true);
      setNotice('Signing secret rotated.');
      settings.reload();
    });
  };
  const test = () => action.run(async () => {
    await api('/api/settings/webhook/test', { method: 'POST' });
    setNotice('Test event queued. It is delivered within a few seconds.');
    setTimeout(deliveries.reload, 6000);
  });
  const retry = (id) => action.run(async () => {
    await api(`/api/webhook-deliveries/${id}/retry`, { method: 'POST' });
    deliveries.reload();
  });

  const secret = settings.data?.webhook.secret;
  return (
    <section className="card">
      <h2>Webhooks</h2>
      <p className="muted small">
        We POST events (<code>payment.captured</code>, <code>payment.failed</code>, <code>order.paid</code>, <code>refund.created</code>, <code>refund.processed</code>, <code>refund.failed</code>) to your URL,
        signed with <code>X-GatPay-Signature</code> = HMAC-SHA256 of the raw body using your signing secret. Failed deliveries retry with backoff for about a day.
      </p>
      <Alert kind="err">{settings.error?.message || action.error}</Alert>
      <Alert kind="ok">{notice}</Alert>
      <form className="row gap-s wrap" onSubmit={save}>
        <input className="grow" type="url" placeholder="https://yourapp.com/webhooks/gatpay" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Webhook URL" />
        <button className="btn btn-primary" disabled={action.busy}>Save</button>
        <button type="button" className="btn" onClick={test} disabled={action.busy || !settings.data?.webhook.url}>Send test event</button>
      </form>
      {secret && (
        <div className="code-row" style={{ marginTop: 12 }}>
          <span className="muted small">Signing secret</span>
          <code>{showSecret ? secret : '•'.repeat(24)}</code>
          <button className="btn btn-sm btn-ghost" onClick={() => setShowSecret(!showSecret)}>{showSecret ? 'Hide' : 'Reveal'}</button>
          <CopyButton text={secret} />
          <button className="btn btn-sm btn-ghost" onClick={rotate}>Rotate</button>
        </div>
      )}

      <h3>Recent deliveries</h3>
      {!deliveries.data ? <Loading /> : deliveries.data.items.length === 0 ? <Empty title="No events sent yet" /> : (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Event</th><th>Status</th><th>Attempts</th><th>Last response</th><th>Created</th><th /></tr></thead>
              <tbody>
                {deliveries.data.items.map((d) => (
                  <tr key={d.id}>
                    <td><code>{d.event}</code></td>
                    <td><Badge value={d.status} /></td>
                    <td>{d.attempts}</td>
                    <td className="small">{d.last_error || (d.last_status_code ? `HTTP ${d.last_status_code}` : '—')}</td>
                    <td className="muted">{dateTime(d.created_at)}</td>
                    <td>{d.status !== 'delivered' && <button className="btn btn-sm btn-ghost" onClick={() => retry(d.id)}>Retry now</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={deliveries.data.page} limit={deliveries.data.limit} total={deliveries.data.total} onPage={setDeliveryPage} />
        </>
      )}
    </section>
  );
}

function Quickstart({ publicUrl }) {
  const create = `curl ${publicUrl}/v1/orders \\
  -u YOUR_KEY_ID:YOUR_KEY_SECRET \\
  -H "Content-Type: application/json" \\
  -d '{
    "amount": 49900,
    "currency": "INR",
    "receipt": "invoice_1042",
    "description": "Pro plan - monthly",
    "callback_url": "https://yourapp.com/payment/done",
    "customer": { "email": "buyer@example.com" }
  }'`;
  const verify = `// Node.js / Express: verify GatPay webhooks
const crypto = require('crypto');

app.post('/webhooks/gatpay', express.raw({ type: 'application/json' }), (req, res) => {
  const expected = crypto.createHmac('sha256', process.env.GATPAY_WEBHOOK_SECRET)
    .update(req.body).digest('hex');
  const given = req.get('X-GatPay-Signature') || '';
  if (given.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    return res.status(400).end();
  }
  const event = JSON.parse(req.body);
  // Use event.id to ignore duplicates; then handle event.event
  if (event.event === 'order.paid') { /* fulfil event.payload.order.receipt */ }
  res.sendStatus(200);
});`;

  return (
    <section className="card">
      <h2>Quickstart</h2>
      <ol className="steps">
        <li>Create an order from your server. Amounts are in paise (49900 = ₹499).</li>
        <li>Redirect the customer to the <code>checkout_url</code> in the response.</li>
        <li>After payment they return to your <code>callback_url</code> with <code>gatpay_order_id</code>. Confirm with <code>GET /v1/orders/:id</code> (status <code>paid</code>) or your <code>order.paid</code> webhook before fulfilling.</li>
      </ol>
      <div className="code-block"><div className="row space"><span className="muted small">Create an order</span><CopyButton text={create} /></div><pre>{create}</pre></div>
      <div className="code-block"><div className="row space"><span className="muted small">Verify webhooks</span><CopyButton text={verify} /></div><pre>{verify}</pre></div>
      <p className="muted small">
        Other endpoints: <code>GET /v1/orders</code>, <code>GET /v1/orders/:id/payments</code>, <code>GET /v1/payments</code>, <code>GET /v1/payments/:id</code>,{' '}
        <code>POST /v1/payments/:id/refund</code>, <code>GET /v1/refunds/:id</code>.
      </p>
    </section>
  );
}

export default function Developers() {
  const { me } = useAuth();
  return (
    <>
      <PageHeader title="Developers" subtitle="API keys, webhooks and integration guide." />
      <ApiKeys active={me.merchant.status === 'active'} />
      <Webhooks />
      <Quickstart publicUrl={me.platform.public_url} />
    </>
  );
}
