import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../auth';
import { Alert, Field, useAction } from '../components/ui';
import { AuthCard } from './Login';

export default function Signup() {
  const { refresh } = useAuth();
  const [form, setForm] = useState({ name: '', business_name: '', email: '', mobile: '', password: '', confirm: '' });
  const { busy, error, setError, run } = useAction();
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) return setError('Passwords do not match');
    const { confirm: _confirm, ...body } = form;
    return run(async () => {
      await api('/api/auth/signup', { method: 'POST', body });
      await refresh();
    });
  };

  return (
    <AuthCard title="Create a merchant account" subtitle="Your account is reviewed by the platform before you can accept payments.">
      <form onSubmit={submit} className="stack">
        <Alert kind="err">{error}</Alert>
        <div className="grid-2">
          <Field label="Your name"><input required maxLength={120} value={form.name} onChange={set('name')} autoComplete="name" /></Field>
          <Field label="Business name"><input required maxLength={160} value={form.business_name} onChange={set('business_name')} autoComplete="organization" /></Field>
        </div>
        <Field label="Email"><input type="email" required value={form.email} onChange={set('email')} autoComplete="email" /></Field>
        <Field label="Mobile (optional)"><input type="tel" value={form.mobile} onChange={set('mobile')} placeholder="+919876543210" autoComplete="tel" /></Field>
        <div className="grid-2">
          <Field label="Password" hint="At least 8 characters"><input type="password" required minLength={8} value={form.password} onChange={set('password')} autoComplete="new-password" /></Field>
          <Field label="Confirm password"><input type="password" required value={form.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
        </div>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p className="muted center small">Already have an account? <Link to="/login">Log in</Link></p>
    </AuthCard>
  );
}
