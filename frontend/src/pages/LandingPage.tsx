import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { SERVICE_LABELS, type ServiceType } from '../types/customer';
import './DashboardPage.css';
import './CrmPages.css';
import './LandingPage.css';

// Lyra's six main stars, placed from their right ascension and declination.
const lyraStars = [
  { name: 'Vega', x: 416, y: 101, r: 7, halo: true, dx: 16, dy: 5 },
  { name: 'ε Lyrae', x: 297, y: 30, r: 3, halo: false, dx: -66, dy: 4 },
  { name: 'ζ Lyrae', x: 290, y: 196, r: 3.4, halo: false, dx: 12, dy: 18 },
  { name: 'δ Lyrae', x: 131, y: 252, r: 3.2, halo: false, dx: -70, dy: 4 },
  { name: 'Sulafat', x: 60, y: 589, r: 4.2, halo: true, dx: 10, dy: 30 },
  { name: 'Sheliak', x: 203, y: 536, r: 3.8, halo: true, dx: 14, dy: 5 },
] as const;

// Every outline ends on a star: written out point by point, not closed with Z,
// so the drawing animation reaches the last one.
const lyraLines = ['M416 101 297 30 290 196 416 101', 'M290 196 131 252 60 589 203 536 290 196'];

type Stage = 'lead' | 'opportunity' | 'converted';

// One customer's week. Each stage lights its star in the constellation beside it.
const story: {
  stage: Stage;
  tag: string;
  title: string;
  when: string;
  body: string;
  row: [string, string, string];
}[] = [
  {
    stage: 'lead',
    tag: 'Lead',
    title: 'Log the call',
    when: 'Monday, 9:12.',
    body: 'Rosa Delgado calls about a leaking water heater. Whoever picks up logs her as a lead, with the trade she needs and a follow-up for Wednesday.',
    row: ['Rosa Delgado', 'Plumbing', 'Follow up Wed, Dec 16'],
  },
  {
    stage: 'opportunity',
    tag: 'Opportunity',
    title: 'Qualify and quote',
    when: 'Wednesday.',
    body: 'She wants a price. The lead becomes an opportunity, and the quote goes out from the same page, so the whole office can see she’s waiting on you.',
    row: ['Q-1042 · Water heater replacement', 'Sent', '$1,480.00'],
  },
  {
    stage: 'converted',
    tag: 'Account',
    title: 'Sign the account',
    when: 'Friday.',
    body: 'She accepts. One click makes her an account, with her contact, the service, a one-year contract term and the install on Casey’s schedule.',
    row: ['Delgado residence', 'New account', 'Install · Mon 8:00 · Casey Morgan'],
  },
];

// Which star each stage lights, and the lines drawn by the time it's reached.
const stageStar: Record<Stage, string> = {
  lead: 'Sulafat',
  opportunity: 'Sheliak',
  converted: 'Vega',
};
const stageOrder: Stage[] = ['lead', 'opportunity', 'converted'];

type SampleAccount = {
  name: string;
  kind: 'Business' | 'Household';
  place: string;
  status: 'New' | 'Renewed';
  start: string;
  end: string;
  services: [string, number][];
  log: [type: 'call' | 'visit' | 'email' | 'meeting', who: string, what: string][];
};

// Sample accounts, one per trade, for the account preview. Illustration only: not live data.
const sampleAccounts: Record<ServiceType, SampleAccount> = {
  hvac: {
    name: 'Halvorsen Property Group',
    kind: 'Business',
    place: 'Two rental duplexes on Elm St',
    status: 'Renewed',
    start: 'Mar 1, 2026',
    end: 'Feb 28, 2027',
    services: [
      ['Seasonal tune-up', 189],
      ['Furnace inspection', 125],
    ],
    log: [
      ['call', 'Ann Smith', 'Booked the spring tune-up.'],
      ['visit', 'Bob Jones', 'Replaced the condenser fan motor.'],
    ],
  },
  plumbing: {
    name: 'Delgado residence',
    kind: 'Household',
    place: '418 Harbor Ave',
    status: 'New',
    start: 'Dec 18, 2026',
    end: 'Dec 17, 2027',
    services: [
      ['Water heater replacement', 1480],
      ['Yearly drain service', 160],
    ],
    log: [
      ['visit', 'Casey Morgan', 'Installed the 50-gallon heater.'],
      ['call', 'Rosa Delgado', 'Asked about a water softener.'],
    ],
  },
  garage_door: {
    name: 'Brooks family',
    kind: 'Household',
    place: '27 Linden Ct',
    status: 'New',
    start: 'Oct 6, 2026',
    end: 'Oct 5, 2027',
    services: [
      ['Spring and roller service', 149],
      ['Opener replacement', 420],
    ],
    log: [
      ['visit', 'Jordan Reyes', 'Replaced both torsion springs.'],
      ['email', 'Jenna Brooks', 'Sent photos of the old opener.'],
    ],
  },
  painting_interior: {
    name: 'Copper Kettle Diner',
    kind: 'Business',
    place: '9 Market St',
    status: 'New',
    start: 'Nov 2, 2026',
    end: 'Nov 1, 2027',
    services: [
      ['Dining room repaint', 2350],
      ['Touch-up visit', 180],
    ],
    log: [
      ['meeting', 'Mae Collins', 'Picked the colours for the booths.'],
      ['visit', 'Riley Brooks', 'Primed the north wall after close.'],
    ],
  },
  painting_exterior: {
    name: 'Osei residence',
    kind: 'Household',
    place: '1102 Ridgeview Rd',
    status: 'New',
    start: 'May 12, 2026',
    end: 'May 11, 2027',
    services: [
      ['Full exterior repaint', 6800],
      ['Trim and shutters', 950],
    ],
    log: [
      ['call', 'Kevin Osei', 'Moved the start to after the rain.'],
      ['visit', 'Avery Chen', 'Power-washed and scraped the siding.'],
    ],
  },
  flooring: {
    name: 'Pinecrest Office Park',
    kind: 'Business',
    place: 'Building C lobby',
    status: 'Renewed',
    start: 'Jan 1, 2026',
    end: 'Dec 31, 2026',
    services: [
      ['Lobby tile replacement', 3200],
      ['Quarterly floor care', 410],
    ],
    log: [
      ['email', 'Dana Ruiz', 'Approved the slate-grey tile.'],
      ['visit', 'Jordan Reyes', 'Laid the first half over the weekend.'],
    ],
  },
  tree: {
    name: 'Alvarez residence',
    kind: 'Household',
    place: '56 Oak Hollow Ln',
    status: 'New',
    start: 'Sep 15, 2026',
    end: 'Sep 14, 2027',
    services: [
      ['Oak pruning', 650],
      ['Stump grinding', 220],
    ],
    log: [
      ['visit', 'Riley Brooks', 'Cleared the limbs over the roof.'],
      ['call', 'Tom Alvarez', 'Wants the stump gone before spring.'],
    ],
  },
  lawn: {
    name: 'Maple Court HOA',
    kind: 'Business',
    place: 'Common lawns and entrance beds',
    status: 'Renewed',
    start: 'Apr 1, 2026',
    end: 'Mar 31, 2027',
    services: [
      ['Weekly mowing and edging', 45],
      ['Spring aeration', 120],
      ['Fall leaf cleanup', 95],
    ],
    log: [
      ['visit', 'Riley Brooks', 'Mowed and edged the north common.'],
      ['call', 'Dana Ruiz', 'Asked to add the entrance beds in May.'],
    ],
  },
};

const tradeKeys = Object.keys(SERVICE_LABELS) as ServiceType[];

const money = (n: number) =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const logLabel = { call: 'Call', visit: 'Visit', email: 'Email', meeting: 'Meeting' } as const;

function Constellation({
  id,
  className,
  children,
}: {
  // Omit the id for a decorative copy that screen readers skip.
  id?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <svg
      viewBox="0 0 520 640"
      className={className}
      {...(id ? { role: 'img', 'aria-labelledby': id } : { 'aria-hidden': true })}
    >
      {id && <title id={id}>The constellation Lyra</title>}
      <g className="lp-sky-lines">
        {lyraLines.map((d) => (
          <path key={d} d={d} pathLength="1" />
        ))}
      </g>
      {children}
      {lyraStars.map((star) => (
        <g key={star.name} className={`lp-star-group lp-star-${star.name.split(' ')[0]}`}>
          {star.halo && <circle cx={star.x} cy={star.y} r={star.r * 4} className="lp-halo" />}
          <circle cx={star.x} cy={star.y} r={star.r} className="lp-star" />
          <text x={star.x + star.dx} y={star.y + star.dy} className="lp-star-name">
            {star.name}
          </text>
        </g>
      ))}
    </svg>
  );
}

// The stage whose step is nearest the middle of the screen.
function useActiveStep(count: number) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const seen = new Map<Element, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target, entry.isIntersecting);
        refs.current.forEach((el, index) => {
          if (el && seen.get(el)) setActive(index);
        });
      },
      { rootMargin: '-45% 0px -45% 0px' },
    );
    for (const el of refs.current) if (el) observer.observe(el);
    return () => observer.disconnect();
  }, [count]);
  return { refs, active };
}

// Which trade the reader has scrolled to in the trades section.
function useScrollIndex(ref: RefObject<HTMLElement | null>, count: number) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = ref.current;
      if (!el) return;
      const box = el.getBoundingClientRect();
      const span = box.height + window.innerHeight * 0.4;
      const progress = (window.innerHeight * 0.8 - box.top) / span;
      setIndex(Math.min(count - 1, Math.max(0, Math.floor(progress * count))));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [ref, count]);
  return index;
}

export default function LandingPage() {
  const auth = useAuth();
  const signedIn = Boolean(auth.user);
  const [trade, setTrade] = useState<ServiceType>('lawn');
  const steps = useActiveStep(story.length);
  const tradesRef = useRef<HTMLElement | null>(null);
  const litTrade = useScrollIndex(tradesRef, tradeKeys.length);

  const activeStage = story[steps.active].stage;
  const reached = stageOrder.indexOf(activeStage);
  const account = sampleAccounts[trade];
  const total = account.services.reduce((sum, [, price]) => sum + price, 0);

  const primaryAction = signedIn ? (
    <Link className="btn btn-primary lp-cta" to="/dashboard">
      Open Lyra
    </Link>
  ) : (
    <Link className="btn btn-primary lp-cta" to="/try">
      Try Lyra free for 14 days
    </Link>
  );

  return (
    <div className="lp">
      <title>Lyra · CRM for home-services teams</title>
      <header className="lp-header">
        <Link className="auth-brand" to="/" aria-label="Lyra home">
          <img src="/lyra.svg" alt="" width="28" height="28" /> Lyra
        </Link>
        <nav className="lp-nav" aria-label="Sections">
          <a href="#pipeline">Pipeline</a>
          <a href="#accounts">Accounts</a>
          <a href="#trades">Trades</a>
          <Link to="/try">Pricing</Link>
        </nav>
        <div className="lp-header-actions">
          {signedIn ? (
            <Link className="btn btn-primary" to="/dashboard">
              Open Lyra
            </Link>
          ) : (
            <>
              <Link className="lp-login" to="/login">
                Log in
              </Link>
              <Link className="btn btn-primary" to="/try">
                Try Lyra free
              </Link>
            </>
          )}
        </div>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-copy">
          <h1>Turn service calls into signed accounts.</h1>
          <p className="lp-lede">
            Lyra is the CRM for home-services teams. Log every lead, qualify it into an opportunity,
            and convert it into an account with its contacts, services and contract term, from HVAC
            to lawn care.
          </p>
          <div className="lp-hero-action">
            {primaryAction}
            {!signedIn && <span className="lp-hero-note">Then from $19 a month.</span>}
          </div>
        </div>

        <figure className="lp-sky">
          <Constellation id="lyra-title" className="lp-sky-hero" />
          <figcaption>
            Lyra, the lyre. Vega is the fifth-brightest star in the night sky.
          </figcaption>
        </figure>
      </section>

      <section className="lp-stage-split" id="pipeline" aria-labelledby="pipeline-title">
        <div className="lp-stage-sky" data-stage={activeStage}>
          <Constellation id="stage-sky-title" className="lp-sky-stage">
            <g className="lp-route" aria-hidden="true">
              <path
                d="M60 589 203 536"
                pathLength="1"
                className={reached >= 1 ? 'is-drawn' : undefined}
              />
              <path
                d="M203 536 290 196 416 101"
                pathLength="1"
                className={reached >= 2 ? 'is-drawn' : undefined}
              />
            </g>
          </Constellation>
          <ol className="lp-stage-key" aria-hidden="true">
            {stageOrder.map((stage, i) => (
              <li key={stage} className={i <= reached ? 'is-lit' : undefined}>
                <span className={`lp-key-dot pipeline-${stage}`} />
                {stageStar[stage]}
                <span className="lp-key-stage">{story[i].tag}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="lp-stage-read">
          <div className="lp-stage-intro">
            <h2 id="pipeline-title">From first call to signed account</h2>
            <p>
              Every customer moves along the same three stars, so the whole office can see where
              each job stands. Here’s one customer’s week.
            </p>
          </div>
          <ol className="lp-steps">
            {story.map((step, i) => (
              <li
                key={step.stage}
                ref={(el) => {
                  steps.refs.current[i] = el;
                }}
                className={`lp-step${i === steps.active ? ' is-active' : ''}`}
              >
                <span className={`tag tag-${step.stage}`}>{step.tag}</span>
                <h3>{step.title}</h3>
                <p>
                  <b>{step.when}</b> {step.body}
                </p>
                <div className="lp-row" aria-label="How this looks in Lyra" role="img">
                  <b>{step.row[0]}</b>
                  <span>{step.row[1]}</span>
                  <span className="lp-row-end">{step.row[2]}</span>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <main className="lp-main">
        <section className="lp-section lp-accounts" id="accounts" aria-labelledby="accounts-title">
          <div className="lp-accounts-copy">
            <h2 id="accounts-title">One page for every account</h2>
            <p className="lp-section-text">
              Contract term, contacts, the services they pay for, every call and visit, and their
              files, priced from your own catalog. Pick your trade to see yours.
            </p>
            <div className="lp-trade-picker" role="group" aria-label="Show a sample account for">
              {tradeKeys.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={trade === key}
                  onClick={() => setTrade(key)}
                >
                  {SERVICE_LABELS[key]}
                </button>
              ))}
            </div>
          </div>

          <figure className="lp-account" aria-live="polite">
            <div className="lp-account-head">
              <strong>{account.name}</strong>
              <span
                className={`tag tag-${account.kind === 'Business' ? 'business' : 'individual'}`}
              >
                {account.kind}
              </span>
            </div>
            <p className="lp-account-place">{account.place}</p>
            <dl className="lp-term">
              <div>
                <dt>Status</dt>
                <dd>
                  <span className={`tag tag-account-${account.status.toLowerCase()}`}>
                    {account.status}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Start date</dt>
                <dd>{account.start}</dd>
              </div>
              <div>
                <dt>End date</dt>
                <dd>{account.end}</dd>
              </div>
            </dl>
            <ul className="lp-services">
              {account.services.map(([service, price]) => (
                <li key={service}>
                  <span>{service}</span>
                  <span>{money(price)}</span>
                </li>
              ))}
              <li className="total">
                <span>Total</span>
                <span>{money(total)}</span>
              </li>
            </ul>
            <ul className="lp-log">
              {account.log.map(([type, who, what]) => (
                <li key={who + what}>
                  <span className={`tag tag-type tag-${type}`}>{logLabel[type]}</span>
                  <span>
                    <b>{who}</b> {what}
                  </span>
                </li>
              ))}
            </ul>
            <figcaption className="sr-only">
              Sample {SERVICE_LABELS[trade]} account, for illustration.
            </figcaption>
          </figure>
        </section>

        <section
          className="lp-section lp-trades"
          id="trades"
          aria-labelledby="trades-title"
          ref={tradesRef}
        >
          <h2 id="trades-title">Built for the work you actually do</h2>
          <p className="lp-section-text">
            Leads, quotes and accounts are sorted by trade, so the painter never wades through the
            plumbing.
          </p>
          <ul className="lp-trade-wall">
            {tradeKeys.map((key, i) => (
              <li key={key} className={i === litTrade ? 'is-lit' : undefined}>
                {SERVICE_LABELS[key]}
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="lp-end" aria-labelledby="closing-title">
        <div className="lp-end-inner">
          <div className="lp-closing">
            <h2 id="closing-title">
              {signedIn ? 'Your leads are waiting.' : 'Try Lyra with your own leads for 14 days.'}
            </h2>
            {primaryAction}
          </div>
          <nav className="lp-end-links" aria-label="Footer">
            <div>
              <h3>Product</h3>
              <a href="#pipeline">Pipeline</a>
              <a href="#accounts">Accounts</a>
              <a href="#trades">Trades</a>
            </div>
            <div>
              <h3>Get started</h3>
              <Link to="/try">Try Lyra free</Link>
              <Link to="/try">Pricing</Link>
              <Link to="/login">Log in</Link>
            </div>
            <div>
              <h3>Customers</h3>
              <Link to="/login">Customer portal</Link>
              <Link to="/signup">Create a customer account</Link>
            </div>
          </nav>
          <div className="lp-end-mark">
            <p className="lp-wordmark" aria-hidden="true">
              Lyra
            </p>
            <Constellation className="lp-sky-footer" />
          </div>
          <p className="lp-end-note">© 2026 Lyra · CRM for home-services teams</p>
        </div>
      </footer>
    </div>
  );
}
