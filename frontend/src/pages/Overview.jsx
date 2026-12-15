import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../api';
import { useAuth } from '../auth';
import { money, moneyCompact, percent, shortDate, methodLabel, dateTime } from '../format';
import { Alert, Badge, Empty, Loading, PageHeader, Stat } from '../components/ui';

function fillDays(daily, days) {
  const byDay = Object.fromEntries(daily.map((d) => [d.day, d]));
  const out = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push(byDay[key] || { day: key, count: 0, volume: 0 });
  }
  return out;
}

function VolumeChart({ daily, days }) {
  const data = fillDays(daily, days);
  const max = Math.max(...data.map((d) => d.volume), 1);
  const labelEvery = Math.ceil(data.length / 7);
  return (
    <div className="chart" role="img" aria-label="Collected amount per day">
      <div className="bars">
        {data.map((d, i) => (
          <div className="bar-col" key={d.day} title={`${shortDate(d.day)}: ${money(d.volume)} · ${d.count} payment${d.count === 1 ? '' : 's'}`}>
            <div className="bar" style={{ height: `${Math.max((d.volume / max) * 100, d.volume ? 2 : 0)}%` }} />
            <div className="bar-label">{i % labelEvery === 0 ? shortDate(d.day) : ''}</div>
          </div>
        ))}
      </div>
      <div className="chart-max muted small">Peak {moneyCompact(max)}</div>
    </div>
  );
}

export default function Overview() {
  const { me } = useAuth();
  const [days, setDays] = useState(30);
  const { data, error, loading } = useApi(`/api/summary?days=${days}`);
  const isAdmin = me.user.role === 'admin';

  return (
    <>
      <PageHeader
        title={isAdmin ? 'Platform overview' : `Welcome, ${me.user.name.split(' ')[0]}`}
        subtitle={isAdmin ? 'All merchants' : me.merchant.business_name}
        actions={
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        }
      />

      {me.merchant?.status === 'pending' && (
        <Alert kind="warn">Your account is waiting for activation by the platform. You can explore the dashboard, but payment links and API keys unlock once it is approved.</Alert>
      )}
      {isAdmin && data?.merchants?.pending > 0 && (
        <Alert kind="warn">
          {data.merchants.pending} merchant{data.merchants.pending === 1 ? ' is' : 's are'} waiting for activation. <Link to="/merchants">Review</Link>
        </Alert>
      )}
      <Alert kind="err">{error?.message}</Alert>

      {loading && !data ? <Loading /> : data && (
        <>
          <div className="stats">
            <Stat label="Collected" value={money(data.totals.captured_volume)} hint={`${data.totals.captured_count} successful payments`} />
            <Stat label="Success rate" value={percent(data.totals.success_rate)} hint={`${data.totals.failed_count} failed`} />
            <Stat label="Refunded" value={money(data.totals.refunded_amount)} />
            <Stat label={isAdmin ? 'Platform fees earned' : 'Platform fees'} value={money(data.totals.platform_fees)} />
            {isAdmin && <Stat label="Merchants" value={data.merchants.total} hint={`${data.merchants.active} active`} />}
          </div>

          <div className="grid-main">
            <section className="card">
              <h2>Collected per day</h2>
              <VolumeChart daily={data.daily} days={days} />
            </section>
            <section className="card">
              <h2>Payment methods</h2>
              {data.methods.length === 0 ? <Empty title="No successful payments yet" /> : (
                <ul className="method-list">
                  {data.methods.map((m) => {
                    const share = m.volume / Math.max(data.totals.captured_volume, 1);
                    return (
                      <li key={m.method}>
                        <div className="row space">
                          <span>{methodLabel(m.method)}</span>
                          <span className="muted small">{m.count} · {money(m.volume)}</span>
                        </div>
                        <div className="meter"><div style={{ width: `${share * 100}%` }} /></div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <section className="card">
            <div className="row space">
              <h2>Recent payments</h2>
              <Link to="/payments" className="small">View all</Link>
            </div>
            {data.recent.length === 0 ? (
              <Empty title="No payments yet">{isAdmin ? 'Payments from all merchants will show here.' : 'Create a payment link or call the API to take your first payment.'}</Empty>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Payment</th>{isAdmin && <th>Merchant</th>}<th>Customer</th><th className="num">Amount</th><th>Status</th><th>Date</th></tr></thead>
                  <tbody>
                    {data.recent.map((p) => (
                      <tr key={p.id}>
                        <td className="mono">{p.id}</td>
                        {isAdmin && <td>{p.merchant_name}</td>}
                        <td>{p.email || p.contact || '—'}</td>
                        <td className="num">{money(p.amount, p.currency)}</td>
                        <td><Badge value={p.status} /></td>
                        <td className="muted">{dateTime(p.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
