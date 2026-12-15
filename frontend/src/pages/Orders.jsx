import { useState } from 'react';
import { api, qs, useApi } from '../api';
import { useAuth } from '../auth';
import { dateTime, money } from '../format';
import { Alert, Badge, CopyButton, Empty, Field, Loading, Modal, PageHeader, Pagination, useAction } from '../components/ui';
import { Filters } from './Payments';

function CreateLink({ onClose, onCreated }) {
  const [form, setForm] = useState({ amount_rupees: '', description: '', receipt: '', email: '', contact: '' });
  const [created, setCreated] = useState(null);
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const order = await api('/api/orders', {
        method: 'POST',
        body: {
          amount_rupees: form.amount_rupees,
          description: form.description || undefined,
          receipt: form.receipt || undefined,
          customer: { email: form.email || undefined, contact: form.contact || undefined },
        },
      });
      setCreated(order);
      onCreated();
    });
  };

  return (
    <Modal title={created ? 'Payment link ready' : 'Create payment link'} onClose={onClose}>
      {created ? (
        <div className="stack">
          <p>Share this link with your customer. It collects <strong>{money(created.amount)}</strong> through Razorpay's secure checkout.</p>
          <div className="code-row"><code>{created.checkout_url}</code></div>
          <div className="row gap-s">
            <CopyButton text={created.checkout_url} label="Copy link" />
            <a className="btn btn-sm" href={created.checkout_url} target="_blank" rel="noreferrer">Open checkout</a>
          </div>
        </div>
      ) : (
        <form className="stack" onSubmit={submit}>
          <Alert kind="err">{error}</Alert>
          <Field label="Amount (₹)"><input type="number" required min="1" step="0.01" value={form.amount_rupees} onChange={set('amount_rupees')} autoFocus /></Field>
          <Field label="Description" hint="Shown to the customer"><input maxLength={255} value={form.description} onChange={set('description')} /></Field>
          <Field label="Your reference (optional)" hint="Invoice or order number"><input maxLength={40} value={form.receipt} onChange={set('receipt')} /></Field>
          <div className="grid-2">
            <Field label="Customer email (optional)"><input type="email" value={form.email} onChange={set('email')} /></Field>
            <Field label="Customer phone (optional)"><input type="tel" value={form.contact} onChange={set('contact')} placeholder="+919876543210" /></Field>
          </div>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create link'}</button>
        </form>
      )}
    </Modal>
  );
}

export default function Orders() {
  const { me } = useAuth();
  const isAdmin = me.user.role === 'admin';
  const [filters, setFilters] = useState({ q: '', status: '', from: '', to: '', page: 1 });
  const [creating, setCreating] = useState(false);
  const { data, error, loading, reload } = useApi(`/api/orders${qs({ ...filters, limit: 20 })}`);
  const canCreate = !isAdmin && me.merchant.status === 'active';

  return (
    <>
      <PageHeader
        title="Payment links"
        subtitle="Orders created from the dashboard or the API. Each has a hosted checkout link."
        actions={!isAdmin && <button className="btn btn-primary" disabled={!canCreate} title={canCreate ? '' : 'Available once your account is activated'} onClick={() => setCreating(true)}>Create payment link</button>}
      />
      <Filters filters={filters} setFilters={setFilters} statuses={['created', 'attempted', 'paid']} placeholder="Order ID, receipt, description, email" />
      <Alert kind="err">{error?.message}</Alert>
      <section className="card flush">
        {loading && !data ? <Loading /> : data && (data.items.length === 0 ? (
          <Empty title="No orders yet">{canCreate ? 'Create a payment link to get paid.' : null}</Empty>
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Order ID</th>{isAdmin && <th>Merchant</th>}<th>Description</th><th>Receipt</th><th className="num">Amount</th><th>Status</th><th>Created</th><th /></tr></thead>
              <tbody>
                {data.items.map((o) => (
                  <tr key={o.id}>
                    <td className="mono">{o.id}</td>
                    {isAdmin && <td>{o.merchant_name}</td>}
                    <td>{o.description || '—'}</td>
                    <td>{o.receipt || '—'}</td>
                    <td className="num">{money(o.amount, o.currency)}</td>
                    <td><Badge value={o.status} /></td>
                    <td className="muted">{dateTime(o.created_at)}</td>
                    <td>{o.status !== 'paid' && <CopyButton text={o.checkout_url} label="Copy link" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {data && <Pagination page={data.page} limit={data.limit} total={data.total} onPage={(page) => setFilters({ ...filters, page })} />}
      </section>
      {creating && <CreateLink onClose={() => setCreating(false)} onCreated={reload} />}
    </>
  );
}
