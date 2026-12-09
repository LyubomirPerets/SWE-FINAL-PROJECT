import { Link, useNavigate } from 'react-router';
import { useAuth } from '../hooks/useAuth';
import { SERVICE_LABELS } from '../types/customer';
import './DashboardPage.css';
import './CrmPages.css';
import './LandingPage.css';

// Sample rows for the product preview. Illustration only: not live data.
const previewLeads = [
  { name: 'Rosa Delgado', trade: 'Plumbing', stage: 'opportunity', label: 'Opportunity' },
  { name: 'Kevin Osei', trade: 'Interior painting', stage: 'opportunity', label: 'Opportunity' },
  { name: 'Jenna Brooks', trade: 'Garage door', stage: 'lead', label: 'Lead' },
  { name: 'Tom Alvarez', trade: 'HVAC', stage: 'converted', label: 'Converted' },
] as const;

// Lyra's six main stars, placed from their right ascension and declination.
const lyraStars = [
  { name: 'Vega', x: 416, y: 101, r: 7, halo: true, dx: 16, dy: 5 },
  { name: 'ε Lyrae', x: 297, y: 30, r: 3, halo: false, dx: -66, dy: 4 },
  { name: 'ζ Lyrae', x: 290, y: 196, r: 3.4, halo: false, dx: 12, dy: 18 },
  { name: 'δ Lyrae', x: 131, y: 252, r: 3.2, halo: false, dx: -70, dy: 4 },
  { name: 'Sulafat', x: 60, y: 589, r: 4.2, halo: true, dx: 10, dy: 30 },
  { name: 'Sheliak', x: 203, y: 536, r: 3.8, halo: true, dx: 14, dy: 5 },
] as const;

const stages = [
  {
    key: 'lead',
    name: 'Lead',
    title: 'Log the call',
    body: 'Name, phone or email, the trade they need, and when to follow up. Anyone on the office team can add one in seconds.',
  },
  {
    key: 'opportunity',
    name: 'Opportunity',
    title: 'Qualify and quote',
    body: 'Move a lead forward once there’s real interest. Filter the pipeline by stage or trade to see what needs a quote this week.',
  },
  {
    key: 'converted',
    name: 'Converted',
    title: 'Convert to an account',
    body: 'One click creates the account, its first contact, the matching service and a one-year contract term.',
  },
] as const;

const accountParts = [
  [
    'Contract term',
    'Start and end dates, with new, renewed and expired status and one-click renewal.',
  ],
  ['Contacts', 'Everyone you deal with at a household or business, with their phone and email.'],
  [
    'Services',
    'What the account pays for, priced from your own service catalog, with a running total.',
  ],
  [
    'Interaction log',
    'Every call, email, meeting and site visit, tied to the contact you spoke with.',
  ],
  ['Files', 'Contracts, quotes and photos stored with the account they belong to.'],
] as const;

const roles = [
  ['Associates', 'Add and qualify leads, convert opportunities, and keep accounts up to date.'],
  ['Managers', 'Everything associates can do, plus the service catalog and pricing.'],
  ['Technicians', 'Read-only access to customers and accounts before they head out on a job.'],
] as const;

export default function LandingPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const signedIn = Boolean(auth.user);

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
          {signedIn ? (
            <Link className="btn btn-primary lp-cta" to="/dashboard">
              Go to your leads
            </Link>
          ) : (
            <>
              <form
                className="lp-signup"
                onSubmit={(event) => {
                  event.preventDefault();
                  const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
                  void navigate('/signup', { state: { email } });
                }}
              >
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  aria-label="Email address"
                  required
                  maxLength={254}
                />
                <button className="btn btn-primary" type="submit">
                  Get started
                </button>
              </form>
              <p className="lp-hero-note">
                Running a business? <Link to="/try">Try Lyra free for 14 days</Link>, from $19 a
                month. Already on the team? <Link to="/login">Log in</Link>
              </p>
            </>
          )}
        </div>

        <figure className="lp-sky">
          <svg viewBox="0 0 520 640" role="img" aria-labelledby="lyra-title">
            <title id="lyra-title">The constellation Lyra</title>
            <g className="lp-sky-lines">
              <path d="M416 101 297 30 290 196Z" pathLength="1" />
              <path d="M290 196 131 252 60 589 203 536Z" pathLength="1" />
            </g>
            {lyraStars.map((star) => (
              <g key={star.name} className={star.name === 'Vega' ? 'lp-vega' : undefined}>
                {star.halo && <circle cx={star.x} cy={star.y} r={star.r * 4} className="lp-halo" />}
                <circle cx={star.x} cy={star.y} r={star.r} className="lp-star" />
                <text x={star.x + star.dx} y={star.y + star.dy} className="lp-star-name">
                  {star.name}
                </text>
              </g>
            ))}
          </svg>
          <figcaption>
            Lyra, the lyre. Vega is the fifth-brightest star in the night sky.
          </figcaption>
        </figure>
      </section>

      <main className="lp-main">
        <section className="lp-section" id="pipeline" aria-labelledby="pipeline-title">
          <div className="lp-pipeline-top">
            <div className="lp-section-head">
              <h2 id="pipeline-title">From first call to signed account</h2>
              <p>
                Every customer moves through the same three stages, so the whole office can see
                where each job stands.
              </p>
            </div>
            <figure className="lp-preview" aria-label="Preview of the Leads page in Lyra">
              <div className="lp-preview-bar" aria-hidden="true">
                <img src="/lyra.svg" alt="" width="16" height="16" />
                <span className="on">Leads</span>
                <span>Accounts</span>
                <span>Services</span>
              </div>
              <div className="lp-preview-body">
                <div className="lp-preview-stages">
                  <div className="lp-stage-mini pipeline-lead">
                    <strong>4</strong> Leads
                  </div>
                  <div className="lp-stage-mini pipeline-opportunity">
                    <strong>6</strong> Opportunities
                  </div>
                  <div className="lp-stage-mini pipeline-converted">
                    <strong>2</strong> Converted
                  </div>
                </div>
                <table className="lp-preview-table">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Trade</th>
                      <th scope="col">Stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewLeads.map((lead) => (
                      <tr key={lead.name}>
                        <td>{lead.name}</td>
                        <td>{lead.trade}</td>
                        <td>
                          <span className={`tag tag-${lead.stage}`}>{lead.label}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <figcaption className="sr-only">Sample data for illustration.</figcaption>
            </figure>
          </div>
          <ol className="lp-stages">
            {stages.map((stage) => (
              <li key={stage.key} className={`lp-stage pipeline-${stage.key}`}>
                <span className={`tag tag-${stage.key}`}>{stage.name}</span>
                <h3>{stage.title}</h3>
                <p>{stage.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="lp-section lp-split" id="accounts" aria-labelledby="accounts-title">
          <div>
            <div className="lp-section-head">
              <h2 id="accounts-title">One page for every account</h2>
              <p>When a customer signs, everything about them lives in one place.</p>
            </div>
            <dl className="lp-parts">
              {accountParts.map(([term, detail]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{detail}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="lp-account" aria-label="Preview of an account page" role="img">
            <div className="lp-account-head">
              <strong>Halvorsen Property Group</strong>
              <span className="tag tag-business">Business</span>
            </div>
            <div className="term-strip lp-term">
              <div>
                <span className="term-label">Status</span>
                <span className="tag tag-account-renewed">Renewed</span>
              </div>
              <div>
                <span className="term-label">Start date</span>
                <span>Mar 1, 2026</span>
              </div>
              <div>
                <span className="term-label">End date</span>
                <span>Feb 28, 2027</span>
              </div>
            </div>
            <ul className="lp-services">
              <li>
                <span>HVAC</span>
                <span>$189.00</span>
              </li>
              <li>
                <span>Plumbing</span>
                <span>$125.00</span>
              </li>
              <li className="total">
                <span>Total</span>
                <span>$314.00</span>
              </li>
            </ul>
            <ul className="lp-log">
              <li>
                <span className="tag tag-type tag-call">Call</span>
                <span>
                  <b>Ann Smith</b> Booked the spring tune-up.
                </span>
              </li>
              <li>
                <span className="tag tag-type tag-visit">Visit</span>
                <span>
                  <b>Bob Jones</b> Replaced the condenser fan motor.
                </span>
              </li>
            </ul>
          </div>
        </section>

        <section className="lp-section" id="trades" aria-labelledby="trades-title">
          <div className="lp-section-head">
            <h2 id="trades-title">Built for the trades</h2>
            <p>Leads and accounts are organized by the work you actually do.</p>
          </div>
          <ul className="chip-list lp-trades">
            {Object.values(SERVICE_LABELS).map((label) => (
              <li key={label} className="chip">
                {label}
              </li>
            ))}
          </ul>
          <dl className="lp-roles">
            {roles.map(([role, detail]) => (
              <div key={role}>
                <dt>{role}</dt>
                <dd>{detail}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className="lp-closing" aria-labelledby="closing-title">
          <h2 id="closing-title">Bring your pipeline into one place.</h2>
          <div className="lp-closing-actions">
            {signedIn ? (
              <Link className="btn btn-primary" to="/dashboard">
                Open Lyra
              </Link>
            ) : (
              <>
                <Link className="btn btn-primary" to="/try">
                  Try Lyra free
                </Link>
                <Link className="btn" to="/signup">
                  Create an account
                </Link>
                <Link className="btn" to="/login">
                  Log in
                </Link>
              </>
            )}
          </div>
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
