import { useApi } from '../api';
import { dateTime } from '../format';
import { Alert, Empty, Loading, PageHeader } from '../components/ui';

export default function AuditLog() {
  const { data, error, loading } = useApi('/api/admin/audit-logs');
  return (
    <>
      <PageHeader title="Audit log" subtitle="The latest 200 sensitive actions: activations, fee changes, keys, refunds and webhook changes." />
      <Alert kind="err">{error?.message}</Alert>
      <section className="card flush">
        {loading && !data ? <Loading /> : data && (data.items.length === 0 ? <Empty title="Nothing logged yet" /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>When</th><th>Action</th><th>By</th><th>Merchant</th><th>Details</th></tr></thead>
              <tbody>
                {data.items.map((a) => (
                  <tr key={a.id}>
                    <td className="muted nowrap">{dateTime(a.created_at)}</td>
                    <td><code>{a.action}</code></td>
                    <td>{a.actor_email || 'System'}</td>
                    <td>{a.merchant_name || '—'}</td>
                    <td className="mono small">{a.details ? JSON.stringify(a.details) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </section>
    </>
  );
}
