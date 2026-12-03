import { Outlet } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import type { Role } from '../types/auth';
import { AppHeader } from './AppHeader';

/** Renders the nested routes only for the given roles. Use inside RequireAuth. */
export function RequireRole({ roles }: { roles: Role[] }) {
  const auth = useAuth();
  if (auth.user && roles.includes(auth.user.role)) return <Outlet />;
  const customer = auth.user?.role === 'customer';
  return (
    <div className="app-shell">
      <title>{customer ? 'Waiting for access | Lyra' : 'No access | Lyra'}</title>
      <AppHeader />
      <main className="app-main">
        <div className="customer-empty">
          {customer ? (
            <>
              <h1>You’re signed up</h1>
              <p>
                Your account is ready, but it doesn’t have access to the CRM yet. Ask a manager to
                give you staff access, then refresh this page.
              </p>
            </>
          ) : (
            <>
              <h1>You don’t have access to this page</h1>
              <p>Only managers can see this page.</p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
