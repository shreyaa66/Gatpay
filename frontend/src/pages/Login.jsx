import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Alert, Field, useAction } from '../components/ui';

export function AuthCard({ title, subtitle, children }) {
  return (
    <div className="auth-screen">
      <div className="auth-card card">
        <div className="logo logo-lg">
          <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="var(--primary)" />
            <path d="M9 21.5 15.5 9h3L12 21.5zM15 21.5 21.5 9h1.5L16.5 21.5z" fill="#fff" />
          </svg>
          <span>GatPay</span>
        </div>
        <h1>{title}</h1>
        <p className="muted">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

export default function Login() {
  const { refresh } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const { busy, error, run } = useAction();

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      await api('/api/auth/login', { method: 'POST', body: { email, password } });
      await refresh();
    });
  };

  return (
    <AuthCard title="Log in" subtitle="Manage payments, refunds and API keys.">
      <form onSubmit={submit} className="stack">
        <Alert kind="err">{error}</Alert>
        <Field label="Email">
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <div className="input-with-btn">
            <input type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>
          </div>
        </Field>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
      </form>
      <p className="muted center small">New business? <Link to="/signup">Create a merchant account</Link></p>
    </AuthCard>
  );
}
