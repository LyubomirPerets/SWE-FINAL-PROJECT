import { useState } from 'react';
import { Link } from 'react-router';
import { cancelSubscription, getBilling, resumeSubscription } from '../api/billing';
import { ApiError } from '../api/client';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { useAuth } from '../hooks/useAuth';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import { usableCompany, type Company } from '../types/auth';
import './TryLyraPage.css';

const PLAN_NAMES: Record<Company['plan'], string> = {
  demo: 'Demo workspace',
  starter: 'Lyra Starter · $19 / month',
  team: 'Lyra Team · $49 / month',
  business: 'Lyra Business · $99 / month',
};

const STATUS_LABELS: Record<string, string> = {
  trialing: 'Free trial',
  active: 'Active',
  past_due: 'Payment overdue',
  canceled: 'Ended',
  unpaid: 'Unpaid',
  incomplete: 'Incomplete',
  incomplete_expired: 'Expired',
  paused: 'Paused',
};

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString(undefined, {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })
    : '—';

export function BillingPage() {
  const auth = useAuth();
  const confirm = useConfirm();
  const { data, setData, errorMessage } = useLoad(
    () => getBilling().then((r) => r.company),
    0,
    'We couldn’t load your plan.',
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function change(cancel: boolean) {
    if (!data) return;
    if (cancel) {
      const ok = await confirm(
        `Cancel your subscription? Lyra stays open until ${day(
          data.status === 'trialing' ? data.trialEndsAt : data.currentPeriodEnd,
        )}, and you won’t be charged again.`,
        { confirmLabel: 'Cancel subscription', danger: true },
      );
      if (!ok) return;
    }
    setPending(true);
    setError('');
    try {
      const { company } = await (cancel ? cancelSubscription() : resumeSubscription());
      setData(company);
      await auth.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t work. Try again.');
    } finally {
      setPending(false);
    }
  }

  const company = data;
  const paid = company && company.plan !== 'demo';
  const ended = company && !usableCompany(company);

  return (
    <div className="app-shell">
      <title>Billing | Lyra</title>
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>Billing</h1>
            <p>Your Lyra plan and subscription.</p>
          </div>
        </div>
        {errorMessage && (
          <p className="auth-error" role="alert">
            {errorMessage}
          </p>
        )}
        {company && (
          <section className="billing-card" aria-label="Your plan">
            <div className="billing-head">
              <div>
                <h2>{company.name}</h2>
                <p>{PLAN_NAMES[company.plan]}</p>
              </div>
              {paid && (
                <span className={`tag billing-status billing-${company.status}`}>
                  {company.cancelAtPeriodEnd && !ended
                    ? 'Ends soon'
                    : (STATUS_LABELS[company.status] ?? company.status)}
                </span>
              )}
            </div>

            {!paid && (
              <p className="try-muted">
                This is the demo business that ships with Lyra. It has no subscription. To see
                buying Lyra, sign up as a new customer and go to <Link to="/try">Try Lyra</Link>.
              </p>
            )}

            {paid && (
              <dl className="billing-facts">
                {!ended && (
                  <div>
                    <dt>
                      {company.cancelAtPeriodEnd
                        ? 'Lyra closes'
                        : company.status === 'trialing'
                          ? 'Trial ends, first charge'
                          : 'Next charge'}
                    </dt>
                    <dd>
                      {day(
                        company.status === 'trialing'
                          ? company.trialEndsAt
                          : company.currentPeriodEnd,
                      )}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Team members</dt>
                  <dd>
                    {company.seatsUsed}
                    {company.seatLimit !== null && ` of ${company.seatLimit}`}
                  </dd>
                </div>
              </dl>
            )}

            {ended && (
              <p className="auth-error" role="alert">
                Your subscription has ended, so your team can’t open Lyra. Your data is kept.
              </p>
            )}
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}

            {paid && !ended && (
              <div className="try-actions">
                {company.cancelAtPeriodEnd ? (
                  <button
                    className="btn btn-primary"
                    disabled={pending}
                    onClick={() => change(false)}
                  >
                    {pending ? 'Saving…' : 'Keep my subscription'}
                  </button>
                ) : (
                  <button className="btn" disabled={pending} onClick={() => change(true)}>
                    {pending ? 'Saving…' : 'Cancel subscription'}
                  </button>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
