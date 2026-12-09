import { Navigate, Outlet } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import type { Role } from '../types/auth';
import { AppHeader } from './AppHeader';
import { Greeting } from './Greeting';

/** Renders the nested routes only for the given roles. Use inside RequireAuth. */
export function RequireRole({ roles }: { roles: Role[] }) {
  const auth = useAuth();
  if (auth.user && roles.includes(auth.user.role)) return <Outlet />;
  // Customers have their own pages; staff pages send them home.
  if (auth.user?.role === 'customer') return <Navigate to="/portal" replace />;
  return (
    <div className="app-shell">
      <title>No access | Lyra</title>
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="customer-empty">
          <h1>You don’t have access to this page</h1>
          <p>
            {roles.includes('customer')
              ? 'This page is for Lyra’s customers.'
              : roles.includes('technician')
                ? 'Only managers and technicians can see this page.'
                : 'Only managers can see this page.'}
          </p>
        </div>
      </main>
    </div>
  );
}
