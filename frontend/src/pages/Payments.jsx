import { useState } from 'react';
import { api, qs, useApi } from '../api';
import { useAuth } from '../auth';
import { dateTime, methodLabel, money, titleCase } from '../format';
import { Alert, Badge, CopyButton, Empty, Field, Loading, Modal, PageHeader, Pagination, useAction } from '../components/ui';

export function Filters({ filters, setFilters, statuses, placeholder }) {
  const [q, setQ] = useState(filters.q);
  const update = (patch) => setFilters({ ...filters, ...patch, page: 1 });
  return (
    <form className="filters" onSubmit={(e) => { e.preventDefault(); update({ q }); }}>
      <input type="search" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
      <select value={filters.status} onChange={(e) => update({ status: e.target.value })} aria-label="Status">
        <option value="">All statuses</option>
        {statuses.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
      </select>
      <input type="date" value={filters.from} onChange={(e) => update({ from: e.target.value })} aria-label="From date" />
      <input type="date" value={filters.to} onChange={(e) => update({ to: e.target.value })} aria-label="To date" />
      <button className="btn">Search</button>
      {(filters.q || filters.status || filters.from || filters.to) && (
        <button type="button" className="btn btn-ghost" onClick={() => { setQ(''); setFilters({ q: '', status: '', from: '', to: '', page: 1 }); }}>Clear</button>
      )}
    </form>
  );
}

function Detail({ label, children }) {
  return (
    <div className="detail">
      <dt>{label}</dt>
      <dd>{children ?? '—'}</dd>
    </div>
  );
}

function PaymentDetail({ id, onClose, onChanged, isAdmin }) {
  const { data, error, loading, reload } = useApi(`/api/payments/${id}`);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [showRefund, setShowRefund] = useState(false);
  const refundAction = useAction();
  const syncAction = useAction();
  const [notice, setNotice] = useState('');

  const p = data?.payment;
  const refundable = p ? p.amount - p.amount_refunded : 0;

  const refund = (e) => {
    e.preventDefault();
    const paise = amount === '' ? undefined : Math.round(Number(amount) * 100);
    const label = money(paise ?? refundable);
    if (!window.confirm(`Refund ${label} to the customer? This sends money back through Razorpay and cannot be undone.`)) return;
    refundAction.run(async () => {
      const r = await api(`/api/payments/${id}/refund`, { method: 'POST', body: { amount: paise, reason: reason || undefined } });
      setNotice(`Refund ${r.id} for ${money(r.amount)} is ${r.status}.`);
      setShowRefund(false);
      setAmount('');
      setReason('');
      reload();
      onChanged();
    });
  };

  const sync = () => syncAction.run(async () => {
    await api(`/api/payments/${id}/sync`, { method: 'POST' });
    setNotice('Status refreshed from Razorpay.');
    reload();
    onChanged();
  });

  return (
    <Modal title="Payment details" onClose={onClose} wide>
      <Alert kind="err">{error?.message || refundAction.error || syncAction.error}</Alert>
      <Alert kind="ok">{notice}</Alert>
      {loading && !data ? <Loading /> : p && (
        <>
          <div className="detail-hero">
            <div>
              <div className="big-amount">{money(p.amount, p.currency)}</div>
              <div className="row gap-s"><Badge value={p.status} />{p.refund_status && <Badge value="refunded" label={`${titleCase(p.refund_status)} refund`} />}</div>
            </div>
            <div className="row gap-s">
              <button className="btn" onClick={sync} disabled={syncAction.busy}>{syncAction.busy ? 'Syncing…' : 'Sync with Razorpay'}</button>
              {(p.status === 'captured') && refundable > 0 && (
                <button className="btn btn-danger" onClick={() => setShowRefund(!showRefund)}>Refund</button>
              )}
            </div>
          </div>

          {showRefund && (
            <form className="card inset stack" onSubmit={refund}>
              <div className="grid-2">
                <Field label="Amount (₹)" hint={`Leave empty to refund the full ${money(refundable)}`}>
                  <input type="number" min="1" step="0.01" max={refundable / 100} value={amount} onChange={(e) => setAmount(e.target.value)} />
                </Field>
                <Field label="Reason (optional)"><input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              </div>
              <div><button className="btn btn-danger" disabled={refundAction.busy}>{refundAction.busy ? 'Refunding…' : 'Issue refund'}</button></div>
            </form>
          )}

          <dl className="details">
            <Detail label="Payment ID"><span className="mono">{p.id}</span> <CopyButton text={p.id} /></Detail>
            <Detail label="Order ID"><span className="mono">{p.order_id}</span></Detail>
            <Detail label="Razorpay reference"><span className="mono">{p.gateway_reference}</span></Detail>
            {isAdmin && <Detail label="Merchant">{p.merchant_name}</Detail>}
            <Detail label="Method">{methodLabel(p.method)}{p.method_detail ? ` · ${p.method_detail}` : ''}</Detail>
            <Detail label="Customer">{[p.email, p.contact].filter(Boolean).join(' · ') || null}</Detail>
            <Detail label="Created">{dateTime(p.created_at)}</Detail>
            <Detail label="Captured">{p.captured_at ? dateTime(p.captured_at) : null}</Detail>
            <Detail label="Refunded">{money(p.amount_refunded)}</Detail>
            <Detail label="Platform fee">{money(p.fee)}</Detail>
            {data.provider_fee != null && <Detail label="Razorpay fee (incl. tax)">{money(data.provider_fee)}</Detail>}
            {data.order.receipt && <Detail label="Receipt">{data.order.receipt}</Detail>}
            {data.order.description && <Detail label="Description">{data.order.description}</Detail>}
            {p.error_description && <Detail label="Failure reason">{p.error_description}</Detail>}
          </dl>

          {data.refunds.length > 0 && (
            <>
              <h3>Refunds</h3>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Refund</th><th className="num">Amount</th><th>Status</th><th>Date</th></tr></thead>
                  <tbody>
                    {data.refunds.map((r) => (
                      <tr key={r.id}><td className="mono">{r.id}</td><td className="num">{money(r.amount)}</td><td><Badge value={r.status} /></td><td className="muted">{dateTime(r.created_at)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

export default function Payments() {
  const { me } = useAuth();
  const isAdmin = me.user.role === 'admin';
  const [filters, setFilters] = useState({ q: '', status: '', from: '', to: '', page: 1 });
  const [selected, setSelected] = useState(null);
  const { data, error, loading, reload } = useApi(`/api/payments${qs({ ...filters, limit: 20 })}`);

  return (
    <>
      <PageHeader title="Payments" subtitle="Every payment attempt, its status and refunds." />
      <Filters filters={filters} setFilters={setFilters} statuses={['captured', 'failed', 'refunded', 'authorized', 'created']} placeholder="Payment ID, order, email, phone, receipt" />
      <Alert kind="err">{error?.message}</Alert>
      <section className="card flush">
        {loading && !data ? <Loading /> : data && (data.items.length === 0 ? (
          <Empty title="No payments found">Try changing the filters.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="clickable">
              <thead>
                <tr><th>Payment ID</th>{isAdmin && <th>Merchant</th>}<th>Customer</th><th>Method</th><th className="num">Amount</th><th>Status</th><th>Created</th></tr>
              </thead>
              <tbody>
                {data.items.map((p) => (
                  <tr key={p.id} onClick={() => setSelected(p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(p.id)}>
                    <td className="mono">{p.id}</td>
                    {isAdmin && <td>{p.merchant_name}</td>}
                    <td>{p.email || p.contact || '—'}</td>
                    <td>{methodLabel(p.method)}</td>
                    <td className="num">{money(p.amount, p.currency)}</td>
                    <td><Badge value={p.status} /></td>
                    <td className="muted">{dateTime(p.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {data && <Pagination page={data.page} limit={data.limit} total={data.total} onPage={(page) => setFilters({ ...filters, page })} />}
      </section>
      {selected && <PaymentDetail id={selected} isAdmin={isAdmin} onClose={() => setSelected(null)} onChanged={reload} />}
    </>
  );
}
