import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { confirmCheckout } from '../api/billing';
import { ApiError } from '../api/client';
import { AuthShell } from '../components/AuthShell';
import { useAuth } from '../hooks/useAuth';
import './TryLyraPage.css';

const nextSteps = [
  ['/services', 'Add your services', 'Your catalog and prices, used on accounts and quotes.'],
  ['/team', 'Invite your team', 'Office staff as associates, crew as technicians.'],
  ['/import', 'Import your customers', 'Bring leads and accounts over from a CSV file.'],
  ['/dashboard', 'Log your first lead', 'The pipeline starts with a phone call.'],
] as const;

/** Back from Stripe Checkout: sets up the workspace, then points the way in. */
export function WelcomePage() {
  const auth = useAuth();
  const [params] = useSearchParams();
  const sessionId = params.get('session_id');
  const [state, setState] = useState<'working' | 'done' | 'failed'>(
    sessionId ? 'working' : 'failed',
  );
  const [error, setError] = useState(sessionId ? '' : 'This link is missing its checkout.');
  const started = useRef(false);
  const { refresh } = auth;

  useEffect(() => {
    if (!sessionId || started.current) return;
    started.current = true;
    confirmCheckout(sessionId)
      .then(() => refresh())
      .then(
        () => setState('done'),
        (err: unknown) => {
          setState('failed');
          setError(
            err instanceof ApiError
              ? err.message
              : 'We couldn’t reach Lyra to finish setting up. Refresh to try again.',
          );
        },
      );
  }, [sessionId, refresh]);

  if (state === 'working') {
    return (
      <AuthShell title="Setting up your workspace…">
        <title>Setting up | Lyra</title>
        <p role="status">Confirming your subscription with Stripe.</p>
      </AuthShell>
    );
  }

  if (state === 'failed') {
    return (
      <AuthShell title="We couldn’t set up your workspace">
        <title>Setup problem | Lyra</title>
        <p className="auth-error" role="alert">
          {error}
        </p>
        <Link className="auth-button" to="/try">
          Back to plans
        </Link>
      </AuthShell>
    );
  }

  const company = auth.company;
  const trialEnds = company?.trialEndsAt
    ? new Date(company.trialEndsAt).toLocaleDateString(undefined, {
        month: 'long',
        day: 'numeric',
      })
    : null;

  return (
    <AuthShell title={`Welcome to Lyra${company ? `, ${company.name}` : ''}`}>
      <title>Welcome | Lyra</title>
      <p>
        Your workspace is ready, and you’re its manager.
        {trialEnds && ` Your free trial runs until ${trialEnds}.`}
      </p>
      <ol className="welcome-steps">
        {nextSteps.map(([to, title, body]) => (
          <li key={to}>
            <Link to={to}>{title}</Link>
            <span>{body}</span>
          </li>
        ))}
      </ol>
      <Link className="auth-button" to="/dashboard">
        Open Lyra
      </Link>
    </AuthShell>
  );
}
