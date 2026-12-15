import { useAuth } from '../auth';
import { dateTime } from '../format';
import { Alert, Badge, PageHeader } from '../components/ui';

export default function Settings() {
  const { me } = useAuth();
  const m = me.merchant;
  return (
    <>
      <PageHeader title="Account" subtitle="Your business profile and settlement setup." />
      {m.status === 'pending' && <Alert kind="warn">Your account is waiting for activation. The platform team reviews new businesses before they can accept payments.</Alert>}
      <section className="card">
        <dl className="details">
          <div className="detail"><dt>Business name</dt><dd>{m.business_name}</dd></div>
          <div className="detail"><dt>Merchant ID</dt><dd className="mono">{m.id}</dd></div>
          <div className="detail"><dt>Status</dt><dd><Badge value={m.status} /></dd></div>
          <div className="detail"><dt>Contact name</dt><dd>{m.name}</dd></div>
          <div className="detail"><dt>Email</dt><dd>{m.email}</dd></div>
          <div className="detail"><dt>Mobile</dt><dd>{m.mobile || '—'}</dd></div>
          <div className="detail"><dt>Platform fee</dt><dd>{(m.fee_bps / 100).toFixed(2)}% per successful payment</dd></div>
          <div className="detail">
            <dt>Settlement account</dt>
            <dd>{m.linked_account_id ? <span className="mono">{m.linked_account_id}</span> : 'Not set up yet: the platform admin links your Razorpay Route account.'}</dd>
          </div>
          <div className="detail"><dt>Joined</dt><dd>{dateTime(m.created_at)}</dd></div>
        </dl>
      </section>
      <p className="muted small">To change your business details, contact the platform team.</p>
    </>
  );
}
