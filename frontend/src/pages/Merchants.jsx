import { useState } from 'react';
import { api, qs, useApi } from '../api';
import { dateTime, money } from '../format';
import { Alert, Badge, Empty, Field, Loading, Modal, PageHeader, useAction } from '../components/ui';

function EditMerchant({ merchant, onClose, onSaved }) {
  const [fee, setFee] = useState((merchant.fee_bps / 100).toString());
  const [account, setAccount] = useState(merchant.linked_account_id || '');
  const { busy, error, run } = useAction();
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await api(`/api/admin/merchants/${merchant.id}`, {
        method: 'PATCH',
        body: { fee_bps: Math.round(Number(fee) * 100), linked_account_id: account.trim() || null },
      });
      onSaved();
      onClose();
    });
  };
  return (
    <Modal title={`Edit ${merchant.business_name}`} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Alert kind="err">{error}</Alert>
        <Field label="Platform fee (%)" hint="Kept by the platform from each successful payment (0–10%)">
          <input type="number" min="0" max="10" step="0.01" required value={fee} onChange={(e) => setFee(e.target.value)} />
        </Field>
        <Field label="Razorpay linked account ID" hint="From Razorpay Dashboard → Route → Linked accounts (acc_…). Payments are settled straight to this account.">
          <input className="mono" placeholder="acc_XXXXXXXXXXXXXX" value={account} onChange={(e) => setAccount(e.target.value)} />
        </Field>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
    </Modal>
  );
}

function CreateMerchant({ onClose, onSaved }) {
  const [form, setForm] = useState({ name: '', business_name: '', email: '', mobile: '', password: '' });
  const { busy, error, run } = useAction();
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await api('/api/admin/merchants', { method: 'POST', body: { ...form, mobile: form.mobile || undefined } });
      onSaved();
      onClose();
    });
  };
  return (
    <Modal title="Add merchant" onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Alert kind="err">{error}</Alert>
        <p className="muted small">The merchant is created as active. Share the login details with them securely and ask them to keep the password private.</p>
        <div className="grid-2">
          <Field label="Contact name"><input required value={form.name} onChange={set('name')} /></Field>
          <Field label="Business name"><input required value={form.business_name} onChange={set('business_name')} /></Field>
        </div>
        <Field label="Login email"><input type="email" required value={form.email} onChange={set('email')} /></Field>
        <Field label="Mobile (optional)"><input type="tel" value={form.mobile} onChange={set('mobile')} placeholder="+919876543210" /></Field>
        <Field label="Initial password" hint="At least 8 characters"><input type="password" required minLength={8} value={form.password} onChange={set('password')} autoComplete="new-password" /></Field>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create merchant'}</button>
      </form>
    </Modal>
  );
}

export default function Merchants() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const { data, error, loading, reload } = useApi(`/api/admin/merchants${qs({ q: search, status })}`);
  const action = useAction();

  const setMerchantStatus = (m, next) => {
    const verb = next === 'active' ? 'Activate' : 'Suspend';
    if (!window.confirm(`${verb} ${m.business_name}?${next === 'suspended' ? ' They will be locked out and their API keys will stop working.' : ''}`)) return;
    action.run(async () => {
      await api(`/api/admin/merchants/${m.id}`, { method: 'PATCH', body: { status: next } });
      reload();
    });
  };

  return (
    <>
      <PageHeader title="Merchants" subtitle="Approve businesses, set fees and settlement accounts." actions={<button className="btn btn-primary" onClick={() => setCreating(true)}>Add merchant</button>} />
      <form className="filters" onSubmit={(e) => { e.preventDefault(); setSearch(q); }}>
        <input type="search" placeholder="Name, email or merchant ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search merchants" />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
        <button className="btn">Search</button>
      </form>
      <Alert kind="err">{error?.message || action.error}</Alert>
      <section className="card flush">
        {loading && !data ? <Loading /> : data && (data.items.length === 0 ? <Empty title="No merchants found" /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Business</th><th>Status</th><th>Fee</th><th>Settlement</th><th className="num">Collected</th><th>Joined</th><th /></tr></thead>
              <tbody>
                {data.items.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <div className="strong">{m.business_name}</div>
                      <div className="muted small">{m.name} · {m.email}</div>
                      <div className="muted small mono">{m.id}</div>
                    </td>
                    <td><Badge value={m.status} /></td>
                    <td>{(m.fee_bps / 100).toFixed(2)}%</td>
                    <td>{m.linked_account_id ? <span className="mono small">{m.linked_account_id}</span> : <span className="muted small">Not linked</span>}</td>
                    <td className="num">{money(m.captured_volume)}<div className="muted small">{m.payment_count} payments</div></td>
                    <td className="muted">{dateTime(m.created_at)}</td>
                    <td>
                      <div className="row gap-s nowrap">
                        {m.status !== 'active' && <button className="btn btn-sm btn-primary" onClick={() => setMerchantStatus(m, 'active')}>Activate</button>}
                        {m.status === 'active' && <button className="btn btn-sm btn-ghost danger-text" onClick={() => setMerchantStatus(m, 'suspended')}>Suspend</button>}
                        <button className="btn btn-sm" onClick={() => setEditing(m)}>Edit</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>
      {editing && <EditMerchant merchant={editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {creating && <CreateMerchant onClose={() => setCreating(false)} onSaved={reload} />}
    </>
  );
}
