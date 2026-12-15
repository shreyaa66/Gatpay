import { useState } from 'react';
import { qs, useApi } from '../api';
import { useAuth } from '../auth';
import { dateTime, money } from '../format';
import { Alert, Badge, Empty, Loading, PageHeader, Pagination } from '../components/ui';
import { Filters } from './Payments';

export default function Refunds() {
  const { me } = useAuth();
  const isAdmin = me.user.role === 'admin';
  const [filters, setFilters] = useState({ q: '', status: '', from: '', to: '', page: 1 });
  const { data, error, loading } = useApi(`/api/refunds${qs({ ...filters, limit: 20 })}`);

  return (
    <>
      <PageHeader title="Refunds" subtitle="Issue refunds from a payment's details. Razorpay usually completes them in 5–7 working days." />
      <Filters filters={filters} setFilters={setFilters} statuses={['pending', 'processed', 'failed']} placeholder="Refund ID or payment ID" />
      <Alert kind="err">{error?.message}</Alert>
      <section className="card flush">
        {loading && !data ? <Loading /> : data && (data.items.length === 0 ? <Empty title="No refunds" /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Refund ID</th><th>Payment ID</th>{isAdmin && <th>Merchant</th>}<th className="num">Amount</th><th>Status</th><th>Reason</th><th>Created</th></tr></thead>
              <tbody>
                {data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.id}</td>
                    <td className="mono">{r.payment_id}</td>
                    {isAdmin && <td>{r.merchant_name}</td>}
                    <td className="num">{money(r.amount, r.currency)}</td>
                    <td><Badge value={r.status} /></td>
                    <td>{r.failure_reason || r.notes?.reason || '—'}</td>
                    <td className="muted">{dateTime(r.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        {data && <Pagination page={data.page} limit={data.limit} total={data.total} onPage={(page) => setFilters({ ...filters, page })} />}
      </section>
    </>
  );
}
