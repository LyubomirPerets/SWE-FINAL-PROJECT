import { useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { resetGreeted } from '../lib/greeting';
import { usableCompany } from '../types/auth';
import { SettingsMenu } from './SettingsMenu';
import { ThemeToggle } from './ThemeToggle';
import { VerifyEmailBanner } from './VerifyEmailBanner';

const ROLE_LABELS = {
  manager: 'Manager',
  associate: 'Associate',
  technician: 'Technician',
  customer: 'Customer',
};

export function AppHeader() {
  const auth = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // The list and the week grid are one "Jobs" tab (see JobsViews).
  const onJobs = pathname === '/jobs' || pathname === '/schedule';
  const jobsTab = (label: string) => (
    // A Link, not a NavLink: NavLink would only mark itself current on /jobs.
    <Link to="/jobs" aria-current={onJobs ? 'page' : undefined}>
      {label}
    </Link>
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  async function logout() {
    if (submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError('');
    try {
      await auth.logout();
      resetGreeted();
      await navigate('/login', { replace: true });
    } catch {
      setError('We couldn’t log you out. Check your connection and try again.');
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  if (!auth.user) return null;
  return (
    <>
      <header className="app-header">
        <Link className="auth-brand" to="/" aria-label="Lyra home">
          <img src="/lyra.svg" width="28" height="28" alt="" /> Lyra
        </Link>
        {auth.user.role === 'customer' && (
          <nav aria-label="Main">
            <NavLink to="/portal">Your services</NavLink>
            <NavLink to="/try">Try Lyra for your business</NavLink>
          </nav>
        )}
        {auth.user.role !== 'customer' && (
          <nav aria-label="Main">
            {auth.user.role === 'technician' ? (
              <>
                {jobsTab('My jobs')}
                <NavLink to="/insights">My work</NavLink>
              </>
            ) : (
              <>
                {auth.user.role === 'manager' && <NavLink to="/insights">Insights</NavLink>}
                <NavLink to="/dashboard">Leads</NavLink>
                <NavLink to="/quotes">Quotes</NavLink>
                {jobsTab('Jobs')}
              </>
            )}
            <NavLink to="/accounts">Accounts</NavLink>
            {auth.user.role === 'manager' ? (
              <SettingsMenu />
            ) : (
              <NavLink to="/services">Services</NavLink>
            )}
          </nav>
        )}
        <div className="app-account">
          <div className="app-identity">
            <strong>{auth.user.name}</strong>
            <span>{auth.user.email}</span>
            <small>
              {ROLE_LABELS[auth.user.role]}
              {auth.user.role !== 'customer' && auth.company && ` · ${auth.company.name}`}
            </small>
          </div>
          <div className="app-actions">
            <ThemeToggle />
            <button className="btn" disabled={pending} onClick={logout}>
              {pending ? 'Logging out…' : 'Log out'}
            </button>
          </div>
        </div>
      </header>
      <VerifyEmailBanner />
      {auth.user.role !== 'customer' && !usableCompany(auth.company) && (
        <p className="auth-error app-logout-error" role="alert">
          Your Lyra subscription has ended, so your workspace is locked.{' '}
          {auth.user.role === 'manager' ? (
            <Link to="/billing">See billing</Link>
          ) : (
            'Talk to your manager.'
          )}
        </p>
      )}
      {error && (
        <p className="auth-error app-logout-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
