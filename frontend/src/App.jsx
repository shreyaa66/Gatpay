import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './components/Layout';
import { Loading } from './components/ui';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Overview from './pages/Overview';
import Payments from './pages/Payments';
import Orders from './pages/Orders';
import Refunds from './pages/Refunds';
import Developers from './pages/Developers';
import Settings from './pages/Settings';
import Merchants from './pages/Merchants';
import AuditLog from './pages/AuditLog';

export default function App() {
  const { me, loading } = useAuth();

  if (loading) return <div className="center-screen"><Loading /></div>;

  if (!me) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  const isAdmin = me.user.role === 'admin';
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Overview />} />
        <Route path="payments" element={<Payments />} />
        <Route path="orders" element={<Orders />} />
        <Route path="refunds" element={<Refunds />} />
        {isAdmin ? (
          <>
            <Route path="merchants" element={<Merchants />} />
            <Route path="audit" element={<AuditLog />} />
          </>
        ) : (
          <>
            <Route path="developers" element={<Developers />} />
            <Route path="settings" element={<Settings />} />
          </>
        )}
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
