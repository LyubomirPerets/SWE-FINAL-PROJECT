import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '../api/client';
import { listJobsBetween, listTechnicians, updateJob } from '../api/jobs';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { JobsViews } from '../components/JobsViews';
import { useAuth } from '../hooks/useAuth';
import { useLoad } from '../hooks/useLoad';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import { SERVICE_LABELS } from '../types/customer';
import { formatDate } from '../types/crm';
import {
  FREQUENCY_LABELS,
  JOB_STATUS_LABELS,
  describeSeries,
  formatCents,
  fromLocalInput,
  toLocalInput,
  type Job,
  type Technician,
} from '../types/jobs';
import './DashboardPage.css';
import './CrmPages.css';
import './SchedulePage.css';

/** A row that isn't a technician: visits nobody has been given yet. */
const UNASSIGNED = 0;

/** Local YYYY-MM-DD for a Date. */
function ymd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Midnight on the Monday of the week containing `d`, local time. */
function mondayOf(d: Date) {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}

/** The ?week= Monday, or this week's if it's missing or malformed. */
function weekFromParam(value: string | null) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return mondayOf(new Date());
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(d.getTime()) ? mondayOf(new Date()) : mondayOf(d);
}

function addDays(d: Date, n: number) {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
}

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function weekLabel(monday: Date) {
  const sunday = addDays(monday, 6);
  const md = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  // "Dec 7 – 13, 2026", or "Nov 30 – Dec 6, 2026" across a month.
  const end = monday.getMonth() === sunday.getMonth() ? String(sunday.getDate()) : md(sunday);
  return `${md(monday)} – ${end}, ${sunday.getFullYear()}`;
}

/** Days with this many visits or more for one technician are flagged as full. */
const BUSY = 4;
/** Technician rows per page of the week grid. */
const TECHS_PER_PAGE = 10;

export function SchedulePage() {
  const auth = useAuth();
  const technicianView = auth.user?.role === 'technician';
  const [params, setParams] = useSearchParams();
  const weekParam = params.get('week');
  // Rebuilt only when the week changes, so they're stable memo dependencies.
  const monday = useMemo(() => weekFromParam(weekParam), [weekParam]);
  const weekKey = ymd(monday);
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(monday, i)), [monday]);
  const today = ymd(new Date());

  const jobs = useLoad(
    (signal) =>
      listJobsBetween(monday.toISOString(), addDays(monday, 7).toISOString(), signal).then(
        (r) => r.jobs,
      ),
    weekKey,
    'We couldn’t load the schedule. Try again.',
  );
  const techs = useLoad<Technician[]>(
    (signal) =>
      technicianView
        ? Promise.resolve([{ id: auth.user!.id, name: auth.user!.name }])
        : listTechnicians(signal).then((r) => r.technicians),
    technicianView,
    'We couldn’t load the technicians.',
  );
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = jobs.data?.find((j) => j.id === selectedId) ?? null;

  function goTo(week: Date) {
    setSelectedId(null);
    const isThisWeek = ymd(week) === ymd(mondayOf(new Date()));
    setParams(isThisWeek ? {} : { week: ymd(week) }, { replace: true, preventScrollReset: true });
  }

  // Each row's visits, by day.
  const rows = useMemo(() => {
    const list = techs.data ?? [];
    const byRow = new Map<number, Job[][]>();
    const rowFor = (id: number) => {
      if (!byRow.has(id))
        byRow.set(
          id,
          days.map(() => []),
        );
      return byRow.get(id)!;
    };
    for (const t of list) rowFor(t.id);
    for (const job of jobs.data ?? []) {
      // Match on the local date, so daylight-saving weeks still line up.
      const index = days.findIndex((day) => ymd(day) === ymd(new Date(job.scheduledAt)));
      if (index >= 0) rowFor(job.assignedTo ?? UNASSIGNED)[index]!.push(job);
    }
    const named = list.map((t) => ({ id: t.id, name: t.name, days: rowFor(t.id) }));
    // Technicians who no longer are, but still have visits this week, keep a row too.
    const formerIds = [...byRow.keys()].filter(
      (id) => id !== UNASSIGNED && !list.some((t) => t.id === id),
    );
    const former = formerIds.map((id) => {
      const days = byRow.get(id)!;
      return { id, name: days.flat()[0]?.technicianName ?? 'Former technician', days };
    });
    const unassigned = byRow.get(UNASSIGNED);
    return [
      ...(unassigned && !technicianView
        ? [{ id: UNASSIGNED, name: 'Unassigned', days: unassigned }]
        : []),
      ...named,
      ...former,
    ];
  }, [jobs.data, techs.data, technicianView, days]);

  const perDay = days.map((_, i) =>
    rows.reduce((n, r) => n + r.days[i]!.filter((j) => j.status !== 'cancelled').length, 0),
  );
  const total = perDay.reduce((a, b) => a + b, 0);
  const unassignedCount =
    rows
      .find((r) => r.id === UNASSIGNED)
      ?.days.flat()
      .filter((j) => j.status === 'scheduled').length ?? 0;

  // Technicians are paged; the unassigned row stays on top of every page.
  const technicianRows = useMemo(() => rows.filter((r) => r.id !== UNASSIGNED), [rows]);
  const pagination = usePagination(technicianRows, '', TECHS_PER_PAGE);
  const unassignedRow = rows.find((r) => r.id === UNASSIGNED);
  const shownRows = unassignedRow ? [unassignedRow, ...pagination.pageItems] : pagination.pageItems;

  function saved(job: Job) {
    jobs.setData((current) => current?.map((j) => (j.id === job.id ? job : j)) ?? null);
  }

  const error = jobs.errorMessage || techs.errorMessage;
  return (
    <div className="app-shell">
      <title>Schedule | Lyra</title>
      <AppHeader />
      <main className="app-main schedule-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>{technicianView ? 'My week' : 'Schedule'}</h1>
            <p>
              {technicianView
                ? 'Your visits this week, day by day.'
                : 'Who’s going where this week. Pick a visit to reassign or move it, or + to book one.'}
            </p>
          </div>
        </div>
        <JobsViews />

        <div className="schedule-nav">
          <div className="page-actions" role="group" aria-label="Week">
            <button className="btn" onClick={() => goTo(addDays(monday, -7))}>
              <span aria-hidden="true">←</span> Previous
            </button>
            <button className="btn" onClick={() => goTo(mondayOf(new Date()))}>
              This week
            </button>
            <button className="btn" onClick={() => goTo(addDays(monday, 7))}>
              Next <span aria-hidden="true">→</span>
            </button>
          </div>
          <p className="schedule-week" aria-live="polite">
            <strong>{weekLabel(monday)}</strong>
            {jobs.data && (
              <span className="muted">
                {' '}
                · {total} {total === 1 ? 'visit' : 'visits'}
                {unassignedCount > 0 && (
                  <span className="schedule-warn"> · {unassignedCount} unassigned</span>
                )}
              </span>
            )}
          </p>
        </div>

        {error ? (
          <div className="auth-error" role="alert">
            {error}{' '}
            <button
              className="btn btn-link"
              onClick={() => {
                jobs.reload();
                techs.reload();
              }}
            >
              Retry
            </button>
          </div>
        ) : !jobs.data || !techs.data ? (
          <p className="muted" role="status">
            Loading the schedule…
          </p>
        ) : (
          <>
            <div
              className="schedule-scroll"
              role="region"
              aria-label={`Schedule for ${weekLabel(monday)}`}
              tabIndex={0}
            >
              <table className="schedule">
                <thead>
                  <tr>
                    <th scope="col" className="schedule-corner">
                      <span className="sr-only">Technician</span>
                    </th>
                    {days.map((d, i) => (
                      <th
                        scope="col"
                        key={i}
                        className={ymd(d) === today ? 'is-today' : undefined}
                        aria-current={ymd(d) === today ? 'date' : undefined}
                      >
                        <span>{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>{' '}
                        <b>{d.getDate()}</b>
                        <small>
                          {perDay[i] ? `${perDay[i]} ${perDay[i] === 1 ? 'visit' : 'visits'}` : '—'}
                        </small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="muted">
                        No technicians yet. Give someone the technician role on the Team page.
                      </td>
                    </tr>
                  )}
                  {shownRows.map((row) => (
                    <tr
                      key={row.id}
                      className={row.id === UNASSIGNED ? 'is-unassigned' : undefined}
                    >
                      <th scope="row">{row.name}</th>
                      {row.days.map((list, i) => {
                        const active = list.filter((j) => j.status !== 'cancelled').length;
                        return (
                          <td
                            key={i}
                            className={[
                              ymd(days[i]!) === today ? 'is-today' : '',
                              row.id !== UNASSIGNED && active >= BUSY ? 'is-busy' : '',
                            ].join(' ')}
                          >
                            {row.id !== UNASSIGNED && active >= BUSY && (
                              <span className="schedule-full">Full day</span>
                            )}
                            {list
                              .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))
                              .map((job) => (
                                <button
                                  key={job.id}
                                  type="button"
                                  className={`visit visit-${job.status}`}
                                  aria-pressed={selectedId === job.id}
                                  onClick={() =>
                                    setSelectedId(selectedId === job.id ? null : job.id)
                                  }
                                >
                                  <span className="visit-time">
                                    {time(job.scheduledAt)}
                                    {job.series && !job.series.stopped && (
                                      <span
                                        className="visit-repeat"
                                        title={FREQUENCY_LABELS[job.series.frequency]}
                                      >
                                        {' '}
                                        ↻<span className="visually-hidden">, repeats</span>
                                      </span>
                                    )}
                                  </span>
                                  <span className="visit-account">{job.accountName}</span>
                                  <span className="visit-trade">
                                    {SERVICE_LABELS[job.serviceType]}
                                    {job.status !== 'scheduled' &&
                                      ` · ${JOB_STATUS_LABELS[job.status]}`}
                                  </span>
                                </button>
                              ))}
                            {!technicianView && ymd(days[i]!) >= today && (
                              <Link
                                className="visit-book"
                                to={`/jobs?book=${ymd(days[i]!)}${row.id === UNASSIGNED ? '' : `&tech=${row.id}`}`}
                                aria-label={`Book a visit for ${row.id === UNASSIGNED ? 'nobody yet' : row.name} on ${days[i]!.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}`}
                              >
                                +
                              </Link>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} noun="technicians" />
          </>
        )}

        {selected && techs.data && (
          <VisitPanel
            key={selected.id}
            job={selected}
            technicians={techs.data}
            canEdit={!technicianView}
            onClose={() => setSelectedId(null)}
            onSaved={saved}
          />
        )}
      </main>
    </div>
  );
}

/** The picked visit: details, and for the office, a new technician or time. */
function VisitPanel({
  job,
  technicians,
  canEdit,
  onClose,
  onSaved,
}: {
  job: Job;
  technicians: Technician[];
  canEdit: boolean;
  onClose: () => void;
  onSaved: (job: Job) => void;
}) {
  const [assignedTo, setAssignedTo] = useState(
    job.assignedTo === null ? '' : String(job.assignedTo),
  );
  const [when, setWhen] = useState(toLocalInput(job.scheduledAt));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const changed =
    assignedTo !== (job.assignedTo === null ? '' : String(job.assignedTo)) ||
    when !== toLocalInput(job.scheduledAt);
  const editable = canEdit && (job.status === 'scheduled' || job.status === 'in_progress');

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!when) return setError('Pick a date and time.');
    setPending(true);
    setError('');
    setNotice('');
    try {
      const { job: updated } = await updateJob(job.id, {
        assignedTo: assignedTo === '' ? null : Number(assignedTo),
        scheduledAt: fromLocalInput(when),
      });
      onSaved(updated);
      setNotice(
        `Saved. ${updated.technicianName ?? 'Nobody'} · ${new Date(updated.scheduledAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'We couldn’t save this visit.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="crm-section visit-panel" aria-labelledby="visit-title">
      <div className="crm-section-head">
        <h2 id="visit-title" ref={heading} tabIndex={-1}>
          {job.accountName} · {SERVICE_LABELS[job.serviceType]}
        </h2>
        <button className="btn btn-link" onClick={onClose}>
          Close
        </button>
      </div>
      <dl className="visit-facts">
        <div>
          <dt>Status</dt>
          <dd>
            <span className={`tag tag-job-${job.status}`}>{JOB_STATUS_LABELS[job.status]}</span>
          </dd>
        </div>
        <div>
          <dt>Address</dt>
          <dd>{job.address ?? '—'}</dd>
        </div>
        <div>
          <dt>Invoice</dt>
          <dd>
            {job.invoice ? `${formatCents(job.invoice.amountCents)} · ${job.invoice.status}` : '—'}
          </dd>
        </div>
        {job.series && (
          <div>
            <dt>Repeats</dt>
            <dd>{describeSeries(job.series, formatDate)}</dd>
          </div>
        )}
        {job.notes && (
          <div className="visit-notes">
            <dt>Notes</dt>
            <dd>{job.notes}</dd>
          </div>
        )}
      </dl>

      {editable ? (
        <form className="visit-form" onSubmit={save} noValidate>
          <fieldset disabled={pending}>
            <div className="form-field">
              <label htmlFor="visit-tech">Technician</label>
              <select
                id="visit-tech"
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
              >
                <option value="">Unassigned</option>
                {technicians.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="visit-when">When</label>
              <input
                id="visit-when"
                type="datetime-local"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
              />
            </div>
            <button className="btn btn-primary" disabled={!changed}>
              {pending ? 'Saving…' : 'Save changes'}
            </button>
          </fieldset>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
        </form>
      ) : (
        canEdit && (
          <p className="muted">
            {JOB_STATUS_LABELS[job.status]} visits can’t be moved. Change it on the{' '}
            <Link to="/jobs">Jobs page</Link>.
          </p>
        )
      )}
      <p className="visit-links">
        <Link to={`/accounts/${job.accountId}`}>Open the account</Link>
      </p>
    </section>
  );
}
