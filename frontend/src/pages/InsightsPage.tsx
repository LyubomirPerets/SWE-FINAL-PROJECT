import { Link, useSearchParams } from 'react-router';
import { getManagerSummary, getTechnicianSummary } from '../api/metrics';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { ExportLink } from '../components/ExportLink';
import { BarList, ColumnChart, Delta, SegmentedBar, StatTile } from '../components/charts/Charts';
import {
  bucketLong,
  bucketShort,
  money,
  moneyAxis,
  moneyShort,
  num,
  pct,
} from '../components/charts/format';
import { useAuth } from '../hooks/useAuth';
import { useLoad } from '../hooks/useLoad';
import { INTERACTION_LABELS, formatDate, formatDateTime, type InteractionType } from '../types/crm';
import { SERVICE_LABELS } from '../types/customer';
import {
  RANGES,
  type ManagerSummary,
  type RangeKey,
  type SeriesPoint,
  type TechnicianSummary,
} from '../types/metrics';
import './DashboardPage.css';
import './CrmPages.css';
import './InsightsPage.css';

const isRange = (v: string | null): v is RangeKey => RANGES.some((r) => r.key === v);
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const hours = (h: number | null) => (h === null ? '—' : `${h} h`);

/** Preset ranges, one row above everything they scope. Kept in the URL. */
function RangePicker({ range, onChange }: { range: RangeKey; onChange: (r: RangeKey) => void }) {
  return (
    <div className="range-picker" role="group" aria-label="Time range">
      {RANGES.map((r) => (
        <button
          key={r.key}
          type="button"
          aria-pressed={r.key === range}
          onClick={() => onChange(r.key)}
        >
          {r.label}
        </button>
      ))}
    </div>
  );
}

/** "previous 30 days", or null for 12 months: the seed data doesn't reach back that far. */
function previousLabel(range: RangeKey) {
  if (range === '12m') return null;
  return `previous ${RANGES.find((r) => r.key === range)!.long}`;
}

function revenuePoints(series: SeriesPoint[], bucket: ManagerSummary['period']['bucket']) {
  return series.map((p) => ({
    short: bucketShort(p.start, bucket),
    long: bucketLong(p.start, bucket),
    value: p.revenueCents,
    note: plural(p.jobsCompleted, 'job') + ' completed',
  }));
}

export function InsightsPage() {
  const auth = useAuth();
  const [params, setParams] = useSearchParams();
  const requested = params.get('range');
  const range: RangeKey = isRange(requested) ? requested : '30d';
  const setRange = (r: RangeKey) =>
    setParams(r === '30d' ? {} : { range: r }, { replace: true, preventScrollReset: true });
  const isTech = auth.user?.role === 'technician';

  return (
    <div className="app-shell">
      <title>Insights | Lyra</title>
      <AppHeader />
      <main className="app-main insights">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>{isTech ? 'My work' : 'Insights'}</h1>
            <p>
              {isTech
                ? 'Your visits, how long they take, and what’s next.'
                : 'Money in, work done and the sales pipeline, at a glance.'}
            </p>
          </div>
        </div>
        <RangePicker range={range} onChange={setRange} />
        {isTech ? <TechnicianView range={range} /> : <ManagerView range={range} />}
      </main>
    </div>
  );
}

/** Loading, error and the "refetch keeps the frame" fade, shared by both views. */
function Frame<T extends { period: { range: RangeKey } }>({
  load,
  range,
  children,
}: {
  load: ReturnType<typeof useLoad<T>>;
  range: RangeKey;
  children: (data: T) => React.ReactNode;
}) {
  if (load.errorMessage)
    return (
      <div className="auth-error" role="alert">
        {load.errorMessage}{' '}
        <button className="btn btn-link" onClick={load.reload}>
          Retry
        </button>
      </div>
    );
  if (!load.data)
    return (
      <p className="muted" role="status">
        Loading…
      </p>
    );
  const stale = load.data.period.range !== range;
  return (
    <div className={`insights-body${stale ? ' is-stale' : ''}`} aria-busy={stale}>
      {children(load.data)}
    </div>
  );
}

function ManagerView({ range }: { range: RangeKey }) {
  const load = useLoad(
    (signal) => getManagerSummary(range, signal),
    range,
    'We couldn’t load the numbers. Try again.',
  );
  return (
    <Frame load={load} range={range}>
      {(d) => <ManagerBody data={d} />}
    </Frame>
  );
}

function ManagerBody({ data: d }: { data: ManagerSummary }) {
  const vs = previousLabel(d.period.range);
  const winTotal = d.pipeline.won + d.pipeline.lost;
  return (
    <>
      <section className="crm-section insights-hero" aria-labelledby="revenue-title">
        <div>
          <h2 id="revenue-title" className="insights-kicker">
            Revenue collected
          </h2>
          <p className="insights-hero-value">{money(d.revenue.collectedCents)}</p>
          {vs && (
            <Delta current={d.revenue.collectedCents} previous={d.revenue.previousCents} vs={vs} />
          )}
        </div>
        <ColumnChart
          points={revenuePoints(d.series, d.period.bucket)}
          format={money}
          axisFormat={moneyAxis}
          label={`Revenue collected per ${d.period.bucket}`}
          valueLabel="Revenue"
          noteLabel="Jobs"
        />
      </section>

      <div className="insights-tiles">
        <StatTile label="Money owed" value={money(d.revenue.outstandingCents)}>
          {plural(d.revenue.outstandingCount, 'open invoice')}
          {d.revenue.overdueCount > 0 && `, ${num(d.revenue.overdueCount)} over 30 days old`}
        </StatTile>
        <StatTile label="Jobs completed" value={num(d.jobs.completed)}>
          {vs ? (
            <Delta current={d.jobs.completed} previous={d.jobs.previousCompleted} vs={vs} />
          ) : (
            `${num(d.jobs.nextSevenDays)} booked for the next 7 days`
          )}
        </StatTile>
        <StatTile
          label="Win rate"
          value={d.pipeline.winRate === null ? '—' : pct(d.pipeline.winRate)}
        >
          {winTotal
            ? `${num(d.pipeline.won)} won of ${plural(winTotal, 'closed lead')}`
            : 'Nothing closed yet'}
        </StatTile>
        <StatTile label="New leads" value={num(d.pipeline.newLeads)}>
          {vs ? (
            <Delta current={d.pipeline.newLeads} previous={d.pipeline.previousNewLeads} vs={vs} />
          ) : (
            `${num(d.pipeline.leads + d.pipeline.opportunities)} still open`
          )}
        </StatTile>
        <StatTile label="Quotes out for an answer" value={money(d.quotes.openCents)}>
          {plural(d.quotes.openCount, 'sent quote')}
        </StatTile>
        <StatTile label="Quotes accepted" value={money(d.quotes.acceptedCents)}>
          {d.quotes.acceptRate === null
            ? 'None decided yet'
            : `${num(d.quotes.accepted)} of ${num(d.quotes.accepted + d.quotes.declined)} decided (${pct(d.quotes.acceptRate)})`}
        </StatTile>
        <StatTile label="Open service requests" value={num(d.requests.open)}>
          {plural(d.requests.received, 'request')} received
        </StatTile>
        <StatTile label="Average time on a job" value={hours(d.jobs.avgHours)}>
          {d.jobs.cancellationRate === null
            ? 'No visits closed yet'
            : `${pct(d.jobs.cancellationRate)} of visits cancelled`}
        </StatTile>
      </div>

      <div className="insights-grid">
        <section className="crm-section" aria-labelledby="services-title">
          <div className="crm-section-head">
            <h2 id="services-title">Revenue by service</h2>
          </div>
          <BarList
            label="Revenue by service"
            format={moneyShort}
            items={d.services
              .filter((s) => s.revenueCents > 0 || s.jobsCompleted > 0)
              .map((s) => ({
                key: s.serviceType,
                label: SERVICE_LABELS[s.serviceType],
                detail: plural(s.jobsCompleted, 'job'),
                value: s.revenueCents,
              }))}
          />
        </section>

        <section className="crm-section" aria-labelledby="techs-title">
          <div className="crm-section-head">
            <h2 id="techs-title">Jobs completed by technician</h2>
          </div>
          {d.technicians.length === 0 ? (
            <p className="muted">No technicians yet. Add them on the Team page.</p>
          ) : (
            <BarList
              label="Jobs completed by technician"
              format={num}
              items={[...d.technicians]
                .sort((a, b) => b.completed - a.completed)
                .map((t) => ({
                  key: t.id,
                  label: t.name,
                  detail: `${moneyShort(t.revenueCents)} collected`,
                  value: t.completed,
                }))}
            />
          )}
        </section>

        <section className="crm-section" aria-labelledby="pipeline-title">
          <div className="crm-section-head">
            <h2 id="pipeline-title">Sales pipeline</h2>
            <Link className="btn btn-link" to="/dashboard">
              Open leads
            </Link>
          </div>
          <div className="insights-pipeline">
            <div className="pipeline-lead">
              <strong>{num(d.pipeline.leads)}</strong> open leads
            </div>
            <div className="pipeline-opportunity">
              <strong>{num(d.pipeline.opportunities)}</strong> opportunities
            </div>
          </div>
          <h3 className="insights-subhead">Closed in this period</h3>
          <SegmentedBar
            label="Leads closed in this period"
            parts={[
              { label: 'Won', value: d.pipeline.won, tone: 'good' },
              { label: 'Lost', value: d.pipeline.lost, tone: 'neutral' },
            ]}
          />
          {d.pipeline.avgDaysToWin !== null && (
            <p className="muted insights-footnote">
              On average {d.pipeline.avgDaysToWin} days from first contact to a signed account.
            </p>
          )}
        </section>

        <section className="crm-section" aria-labelledby="contact-title">
          <div className="crm-section-head">
            <h2 id="contact-title">Customer contact</h2>
          </div>
          {d.interactions.length === 0 ? (
            <p className="muted">No calls, emails or visits logged in this period.</p>
          ) : (
            <BarList
              label="Logged customer contact by type"
              format={num}
              items={d.interactions.map((i) => ({
                key: i.type,
                label: INTERACTION_LABELS[i.type as InteractionType] ?? i.type,
                value: i.count,
              }))}
            />
          )}
        </section>

        <section className="crm-section insights-wide" aria-labelledby="renewals-title">
          <div className="crm-section-head">
            <h2 id="renewals-title">Contracts ending in the next 90 days</h2>
          </div>
          {d.renewals.length === 0 ? (
            <p className="muted">No contracts end in the next 90 days.</p>
          ) : (
            <ul className="plain-list insights-renewals">
              {d.renewals.map((r) => (
                <li key={r.accountId}>
                  <Link to={`/accounts/${r.accountId}`}>{r.name}</Link>
                  <span className={r.daysLeft <= 14 ? 'insights-soon' : 'muted'}>
                    Ends {formatDate(r.endDate)} ·{' '}
                    {r.daysLeft === 0 ? 'today' : `in ${plural(r.daysLeft, 'day')}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="crm-section insights-wide" aria-labelledby="export-title">
          <div className="crm-section-head">
            <h2 id="export-title">Download your data</h2>
          </div>
          <p className="muted insights-export-note">
            Spreadsheets of everything, not just this period. Times are Eastern.
          </p>
          <div className="page-actions">
            <ExportLink name="accounts" label="Accounts" />
            <ExportLink name="leads" label="Leads" />
            <ExportLink name="jobs" label="Jobs" />
            <ExportLink name="invoices" label="Invoices" />
          </div>
        </section>
      </div>
    </>
  );
}

function TechnicianView({ range }: { range: RangeKey }) {
  const load = useLoad(
    (signal) => getTechnicianSummary(range, signal),
    range,
    'We couldn’t load your numbers. Try again.',
  );
  return (
    <Frame load={load} range={range}>
      {(d) => <TechnicianBody data={d} />}
    </Frame>
  );
}

function TechnicianBody({ data: d }: { data: TechnicianSummary }) {
  const vs = previousLabel(d.period.range);
  return (
    <>
      <div className="insights-tiles">
        <StatTile label="Jobs completed" value={num(d.jobs.completed)}>
          {vs && <Delta current={d.jobs.completed} previous={d.jobs.previousCompleted} vs={vs} />}
        </StatTile>
        <StatTile label="Booked for the next 7 days" value={num(d.jobs.nextSevenDays)}>
          {d.jobs.inProgress > 0 && `${num(d.jobs.inProgress)} under way now`}
        </StatTile>
        <StatTile label="Average time on a job" value={hours(d.jobs.avgHours)} />
      </div>

      <div className="insights-grid">
        <section className="crm-section insights-wide" aria-labelledby="done-title">
          <div className="crm-section-head">
            <h2 id="done-title">Jobs completed</h2>
          </div>
          <ColumnChart
            points={d.series.map((p) => ({
              short: bucketShort(p.start, d.period.bucket),
              long: bucketLong(p.start, d.period.bucket),
              value: p.jobsCompleted,
            }))}
            format={(v) => plural(v, 'job')}
            axisFormat={num}
            label={`Jobs completed per ${d.period.bucket}`}
            valueLabel="Jobs completed"
            height={200}
          />
        </section>

        <section className="crm-section" aria-labelledby="next-title">
          <div className="crm-section-head">
            <h2 id="next-title">Coming up</h2>
            <Link className="btn btn-link" to="/jobs">
              All my jobs
            </Link>
          </div>
          {d.upcoming.length === 0 ? (
            <p className="muted">Nothing on your schedule yet.</p>
          ) : (
            <ul className="plain-list insights-renewals">
              {d.upcoming.map((j) => (
                <li key={j.id}>
                  <span>
                    <b>{j.accountName}</b>
                    {j.city && <span className="muted"> · {j.city}</span>}
                    <br />
                    <small className="muted">{SERVICE_LABELS[j.serviceType]}</small>
                  </span>
                  <span className={j.status === 'in_progress' ? 'insights-soon' : 'muted'}>
                    {j.status === 'in_progress' ? 'Under way' : formatDateTime(j.scheduledAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="crm-section" aria-labelledby="mix-title">
          <div className="crm-section-head">
            <h2 id="mix-title">By service</h2>
          </div>
          {d.services.length === 0 ? (
            <p className="muted">No completed jobs in this period.</p>
          ) : (
            <BarList
              label="Jobs completed by service"
              format={num}
              items={d.services
                .sort((a, b) => b.jobsCompleted - a.jobsCompleted)
                .map((s) => ({
                  key: s.serviceType,
                  label: SERVICE_LABELS[s.serviceType],
                  value: s.jobsCompleted,
                }))}
            />
          )}
        </section>
      </div>
    </>
  );
}
