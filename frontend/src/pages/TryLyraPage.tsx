import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { getPlans, startCheckout, type Plan, type PlanId } from '../api/billing';
import { ApiError } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import { useLoad } from '../hooks/useLoad';
import './LandingPage.css';
import './TryLyraPage.css';

const dollars = (cents: number) => `$${(cents / 100).toFixed(0)}`;

const seatsLabel = (plan: Plan) =>
  plan.seats === null ? 'Unlimited team members' : `Up to ${plan.seats} team members`;

// Competitors' published list prices (monthly, in US dollars) as reported in December
// 2026. Where a vendor only discounts for annual billing, that's noted. Lyra bills monthly
// with no annual commitment.
const competitors = [
  {
    name: 'Jobber',
    entry: '$29 (annual) or $49',
    entryNote: '1 user',
    team: '+$29 per extra user',
  },
  { name: 'Housecall Pro', entry: '$59 (annual) or $79', entryNote: '1 user', team: '$149' },
  { name: 'GorillaDesk', entry: '$49', entryNote: '1 route', team: '$99' },
] as const;

export function TryLyraPage() {
  const auth = useAuth();
  const [params] = useSearchParams();
  const fromUrl = params.get('plan');
  const [selected, setSelected] = useState<PlanId>(
    fromUrl === 'starter' || fromUrl === 'business' ? fromUrl : 'team',
  );
  const { data, errorMessage } = useLoad(() => getPlans(), 0, 'We couldn’t load our plans.');
  const plan = data?.plans.find((p) => p.id === selected);
  const checkoutRef = useRef<HTMLElement>(null);
  const loaded = data !== null;

  // Back from signing up (…#checkout): pick up where they left off.
  useEffect(() => {
    if (loaded && window.location.hash === '#checkout') {
      checkoutRef.current?.scrollIntoView({ block: 'start' });
    }
  }, [loaded]);

  function choose(id: PlanId) {
    setSelected(id);
    checkoutRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const trialDays = data?.trialDays ?? 14;

  return (
    <div className="lp try">
      <title>Try Lyra · Pricing</title>
      <header className="lp-header">
        <Link className="auth-brand" to="/" aria-label="Lyra home">
          <img src="/lyra.svg" alt="" width="28" height="28" /> Lyra
        </Link>
        <nav className="lp-nav" aria-label="Sections">
          <Link to="/">Product</Link>
          <a href="#plans">Plans</a>
          <a href="#compare">Compare</a>
        </nav>
        <div className="lp-header-actions">
          {auth.user ? (
            auth.user.role === 'customer' ? (
              <Link className="lp-login" to="/portal">
                Your services
              </Link>
            ) : (
              <Link className="btn btn-primary" to="/dashboard">
                Open Lyra
              </Link>
            )
          ) : (
            <Link className="lp-login" to="/login?next=%2Ftry">
              Log in
            </Link>
          )}
        </div>
      </header>

      <main className="lp-main">
        <section className="try-hero" aria-labelledby="try-title">
          <p className="try-eyebrow">Try Lyra free for {trialDays} days</p>
          <h1 id="try-title">Run your whole shop on Lyra for $19 a month.</h1>
          <p className="lp-lede">
            Leads, quotes, scheduling, invoices and reminders for home-services teams. Every plan
            gets every feature, billed monthly with no annual contract. Cancel any time before your
            trial ends and you pay nothing.
          </p>
        </section>

        {params.get('plan') && params.has('canceled') && (
          <p className="auth-notice try-notice" role="status">
            Checkout was canceled. Nothing was charged.
          </p>
        )}

        <section id="plans" className="try-plans" aria-label="Plans">
          {errorMessage && (
            <p className="auth-error" role="alert">
              {errorMessage}
            </p>
          )}
          {data?.plans.map((p) => (
            <article
              key={p.id}
              className={`try-plan${p.id === selected ? ' is-selected' : ''}`}
              aria-labelledby={`plan-${p.id}`}
            >
              {p.id === 'team' && <span className="try-badge">Most popular</span>}
              <h2 id={`plan-${p.id}`}>{p.name.replace('Lyra ', '')}</h2>
              <p className="try-price">
                <strong>{dollars(p.monthlyCents)}</strong>
                <span>/ month</span>
              </p>
              <p className="try-seats">{seatsLabel(p)}</p>
              <p className="try-blurb">{p.blurb}</p>
              <button
                type="button"
                className={`btn${p.id === selected ? ' btn-primary' : ''}`}
                aria-pressed={p.id === selected}
                onClick={() => choose(p.id)}
              >
                {p.id === selected ? 'Selected' : `Choose ${p.name.replace('Lyra ', '')}`}
              </button>
            </article>
          ))}
        </section>

        {data && (
          <section className="try-included" aria-labelledby="included-title">
            <h2 id="included-title">Included in every plan</h2>
            <ul>
              {data.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </section>
        )}

        <section
          id="checkout"
          ref={checkoutRef}
          className="try-checkout"
          aria-labelledby="checkout-title"
        >
          <h2 id="checkout-title">
            {plan ? `Start your ${plan.name} trial` : 'Start your free trial'}
          </h2>
          {plan && <CheckoutStep plan={plan} trialDays={trialDays} />}
        </section>

        <section id="compare" className="lp-section try-compare" aria-labelledby="compare-title">
          <div className="lp-section-head">
            <h2 id="compare-title">Less than the field-service CRMs you’re comparing</h2>
            <p>Monthly list prices for a one-person plan and a small-team plan.</p>
          </div>
          <div className="try-table-wrap">
            <table className="try-table">
              <thead>
                <tr>
                  <th scope="col">CRM</th>
                  <th scope="col">Entry plan</th>
                  <th scope="col">Small team</th>
                </tr>
              </thead>
              <tbody>
                <tr className="is-lyra">
                  <th scope="row">Lyra</th>
                  <td>
                    $19 <small>3 team members, monthly</small>
                  </td>
                  <td>
                    $49 <small>10 team members</small>
                  </td>
                </tr>
                {competitors.map((c) => (
                  <tr key={c.name}>
                    <th scope="row">{c.name}</th>
                    <td>
                      {c.entry} <small>{c.entryNote}</small>
                    </td>
                    <td>{c.team}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="try-footnote">
            Competitor prices are their published list prices as of December 2026, in US dollars per
            month. “Annual” means that price needs a yearly contract. Prices change, so check each
            vendor’s site.
          </p>
        </section>
      </main>

      <footer className="lp-footer">
        <span className="auth-brand lp-footer-brand">
          <img src="/lyra.svg" alt="" width="20" height="20" /> Lyra
        </span>
        <span>CRM for home-services teams</span>
      </footer>
    </div>
  );
}

/** The last step: sign in, name the company, and go to Stripe. */
function CheckoutStep({ plan, trialDays }: { plan: Plan; trialDays: number }) {
  const auth = useAuth();
  const [companyName, setCompanyName] = useState('');
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [pending, setPending] = useState(false);
  // Fixed at first render: the trial starts when they check out, moments from now.
  const [firstCharge] = useState(() =>
    new Date(Date.now() + trialDays * 86_400_000).toLocaleDateString(undefined, {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }),
  );

  if (auth.status === 'loading') return <p className="try-muted">Checking your sign-in…</p>;

  if (!auth.user) {
    const next = encodeURIComponent(`/try?plan=${plan.id}#checkout`);
    return (
      <div className="try-step">
        <p>
          First, create your Lyra login. You’ll be the manager of your company’s workspace and can
          add your team after.
        </p>
        <div className="try-actions">
          <Link className="btn btn-primary" to={`/signup?next=${next}`}>
            Create your login
          </Link>
          <Link className="btn" to={`/login?next=${next}`}>
            I already have one
          </Link>
        </div>
      </div>
    );
  }

  if (auth.user.role !== 'customer') {
    return (
      <div className="try-step">
        <p>
          You’re already using Lyra
          {auth.company ? ` with ${auth.company.name}` : ''}.
        </p>
        <div className="try-actions">
          <Link className="btn btn-primary" to="/dashboard">
            Open Lyra
          </Link>
          {auth.user.role === 'manager' && (
            <Link className="btn" to="/billing">
              Billing
            </Link>
          )}
        </div>
      </div>
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setError('');
    setFieldError('');
    if (companyName.trim().length < 2) {
      setFieldError('Enter your company’s name');
      return;
    }
    setPending(true);
    try {
      const { url } = await startCheckout(plan.id, companyName.trim());
      window.location.assign(url);
    } catch (err) {
      setPending(false);
      if (err instanceof ApiError && err.details.companyName) {
        setFieldError(err.details.companyName[0] ?? '');
      } else {
        setError(err instanceof ApiError ? err.message : 'We couldn’t reach checkout. Try again.');
      }
    }
  }

  return (
    <form className="try-step" onSubmit={submit} noValidate>
      <p>
        Signed in as <strong>{auth.user.email}</strong>. Your workspace starts empty, just for your
        company.
      </p>
      <label className="try-field">
        <span>Company name</span>
        <input
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          placeholder="e.g. Northside Heating & Air"
          maxLength={80}
          autoComplete="organization"
          aria-invalid={Boolean(fieldError)}
          aria-describedby={fieldError ? 'company-error' : undefined}
        />
        {fieldError && (
          <small id="company-error" className="try-field-error">
            {fieldError}
          </small>
        )}
      </label>
      <dl className="try-summary">
        <div>
          <dt>{plan.name}</dt>
          <dd>{dollars(plan.monthlyCents)} / month</dd>
        </div>
        <div>
          <dt>Due today</dt>
          <dd>$0.00</dd>
        </div>
        <div>
          <dt>First charge</dt>
          <dd>{firstCharge}, unless you cancel</dd>
        </div>
      </dl>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <div className="try-actions">
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? 'Opening checkout…' : `Start ${trialDays}-day free trial`}
        </button>
      </div>
      <p className="try-muted">
        Payment is handled by Stripe in test mode. Use card 4242 4242 4242 4242, any future date and
        any CVC.
      </p>
    </form>
  );
}
