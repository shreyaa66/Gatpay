import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { Badge } from './ui';

function Logo() {
  return (
    <div className="logo">
      <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="var(--primary)" />
        <path d="M9 21.5 15.5 9h3L12 21.5zM15 21.5 21.5 9h1.5L16.5 21.5z" fill="#fff" />
      </svg>
      <span>GatPay</span>
    </div>
  );
}

export default function Layout() {
  const { me, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const isAdmin = me.user.role === 'admin';

  const links = [
    ['/', 'Overview'],
    ['/payments', 'Payments'],
    ['/orders', 'Payment links'],
    ['/refunds', 'Refunds'],
    ...(isAdmin ? [['/merchants', 'Merchants'], ['/audit', 'Audit log']] : [['/developers', 'Developers'], ['/settings', 'Account']]),
  ];

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-top">
          <Logo />
          <button className="icon-btn menu-btn" onClick={() => setOpen(!open)} aria-label="Toggle menu" aria-expanded={open}>☰</button>
        </div>
        <nav onClick={() => setOpen(false)}>
          {links.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="who">
            <div className="who-name">{me.merchant?.business_name || me.user.name}</div>
            <div className="muted small">{me.user.email}</div>
            <div className="row gap-s" style={{ marginTop: 8 }}>
              <Badge value={me.platform.mode} label={`${me.platform.mode} mode`} />
              {isAdmin && <Badge value="neutral" label="Admin" />}
            </div>
          </div>
          <button className="btn btn-sm btn-ghost" onClick={logout}>Log out</button>
        </div>
      </aside>
      <main className="content" key={location.pathname}>
        {me.platform.mode === 'test' && (
          <div className="mode-strip">Test mode: payments use Razorpay test credentials and no real money moves.</div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
