import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { listAccounts } from '../api/accounts';
import { ApiError } from '../api/client';
import {
  createJob,
  deleteJob,
  listJobs,
  listTechnicians,
  sendReminder,
  updateJob,
  type JobInput,
} from '../api/jobs';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { JobsViews } from '../components/JobsViews';
import { ExportLink } from '../components/ExportLink';
import { EntityForm } from '../components/EntityForm';
import { RequestQueue } from '../components/RequestQueue';
import { SeriesPanel } from '../components/SeriesPanel';
import { createInvoice, voidInvoice } from '../api/portal';
import { useAuth } from '../hooks/useAuth';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import type { FieldDef } from '../lib/forms';
import { formatDate, formatDateTime } from '../types/crm';
import { SERVICE_LABELS } from '../types/customer';
import {
  FREQUENCY_LABELS,
  JOB_STATUS_LABELS,
  REPEAT_FIELDS,
  describeSeries,
  formatCents,
  fromLocalInput,
  repeatFromForm,
  toLocalInput,
  type Job,
  type JobFormValues,
  type JobStatus,
} from '../types/jobs';
import './DashboardPage.css';
import './CrmPages.css';
import './PortalPage.css';

type View = 'upcoming' | 'done' | 'all';
type Editing =
  | { mode: 'create'; day?: string; tech?: string }
  | { mode: 'edit'; job: Job }
  | { mode: 'invoice'; job: Job }
  | null;

const OPEN: JobStatus[] = ['scheduled', 'in_progress'];
const VIEW_LABELS: Record<View, string> = {
  upcoming: 'Open jobs',
  done: 'Completed and cancelled',
  all: 'All jobs',
};

/** The local Monday (YYYY-MM-DD) of the week holding an ISO time, as the week grid's ?week=. */
function mondayKey(iso: string) {
  const d = new Date(iso);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const byTime = (a: Job, b: Job) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id - b.id;

export function JobsPage() {
  const auth = useAuth();
  const confirm = useConfirm();
  const technician = auth.user?.role === 'technician';
  const { data, setData, errorMessage, reload } = useLoad(
    async (signal) => {
      // Technicians only need their own jobs; the office also needs the form's choices.
      const [jobs, accounts, technicians] = await Promise.all([
        listJobs(signal).then((r) => r.jobs),
        technician ? [] : listAccounts(signal).then((r) => r.accounts),
        technician ? [] : listTechnicians(signal).then((r) => r.technicians),
      ]);
      return { jobs, accounts, technicians };
    },
    technician,
    'We couldn’t load jobs. Try again.',
  );
  const [view, setView] = useState<View>('upcoming');
  const [techFilter, setTechFilter] = useState('');
  const [params, setParams] = useSearchParams();
  // ?book=YYYY-MM-DD&tech=3 opens the form for that day and technician: the week grid's
  // empty-slot "+" links here.
  const [editing, setEditing] = useState<Editing>(() => {
    const day = params.get('book');
    if (technician || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    return { mode: 'create', day, tech: params.get('tech') ?? '' };
  });
  // Where "Back to the week" goes once a visit booked from the week grid is saved.
  const [weekLink, setWeekLink] = useState<string | null>(null);
  function closeForm() {
    setEditing(null);
    if (params.has('book')) setParams({}, { replace: true });
  }
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const acting = useRef(false);

  const visible = useMemo(
    () =>
      (data?.jobs ?? []).filter(
        (j) =>
          (view === 'all' || (view === 'upcoming') === OPEN.includes(j.status)) &&
          (!techFilter ||
            (techFilter === 'none' ? j.assignedTo === null : String(j.assignedTo) === techFilter)),
      ),
    [data, view, techFilter],
  );
  const pagination = usePagination(visible, `${view}|${techFilter}`);

  const fields = useMemo<FieldDef[]>(() => {
    if (technician) {
      return [
        { key: 'status', label: 'Status', type: 'select', options: JOB_STATUS_LABELS },
        { key: 'notes', label: 'Notes', type: 'textarea', wide: true },
      ];
    }
    return [
      {
        key: 'accountId',
        label: 'Account',
        type: 'select',
        required: true,
        options: {
          '': 'Choose an account',
          ...Object.fromEntries((data?.accounts ?? []).map((a) => [String(a.id), a.name])),
        },
      },
      { key: 'serviceType', label: 'Trade', type: 'select', options: SERVICE_LABELS },
      { key: 'scheduledAt', label: 'When', type: 'datetime-local', required: true },
      {
        key: 'assignedTo',
        label: 'Technician',
        type: 'select',
        options: {
          '': 'Not assigned yet',
          ...Object.fromEntries((data?.technicians ?? []).map((t) => [String(t.id), t.name])),
        },
      },
      ...(editing?.mode === 'edit'
        ? [{ key: 'status', label: 'Status', type: 'select', options: JOB_STATUS_LABELS } as const]
        : REPEAT_FIELDS),
      { key: 'notes', label: 'Notes', type: 'textarea', wide: true },
    ];
  }, [technician, data, editing]);

  function initialValues(): JobFormValues {
    if (editing?.mode === 'edit') {
      const j = editing.job;
      return {
        accountId: String(j.accountId),
        serviceType: j.serviceType,
        scheduledAt: toLocalInput(j.scheduledAt),
        assignedTo: j.assignedTo === null ? '' : String(j.assignedTo),
        status: j.status,
        notes: j.notes ?? '',
        repeat: '',
        endsOn: '',
      };
    }
    const preset = editing?.mode === 'create' ? editing : null;
    return {
      accountId: '',
      serviceType: 'hvac',
      scheduledAt: preset?.day ? `${preset.day}T09:00` : '',
      assignedTo: preset?.tech ?? '',
      status: 'scheduled',
      notes: '',
      repeat: '',
      endsOn: '',
    };
  }

  function toInput(v: JobFormValues): JobInput {
    if (technician) return { status: v.status as JobStatus, notes: v.notes };
    return {
      accountId: Number(v.accountId),
      serviceType: v.serviceType,
      scheduledAt: fromLocalInput(v.scheduledAt),
      assignedTo: v.assignedTo ? Number(v.assignedTo) : null,
      notes: v.notes,
      ...(editing?.mode === 'edit'
        ? { status: v.status as JobStatus }
        : { repeat: repeatFromForm(v) }),
    };
  }

  function saved(job: Job, message: string) {
    setData((current) =>
      current
        ? {
            ...current,
            jobs: [...current.jobs.filter((j) => j.id !== job.id), job].sort(byTime),
          }
        : current,
    );
    closeForm();
    setActionError('');
    setWeekLink(null);
    setNotice(message);
  }

  async function act(job: Job, run: () => Promise<void>, failure: string) {
    if (acting.current) return;
    acting.current = true;
    setBusyId(job.id);
    setNotice('');
    setWeekLink(null);
    setActionError('');
    try {
      await run();
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : failure);
    } finally {
      acting.current = false;
      setBusyId(null);
    }
  }

  const setStatus = (job: Job, status: JobStatus) =>
    act(
      job,
      async () => {
        const updated = (await updateJob(job.id, { status })).job;
        saved(updated, `${job.accountName}: ${JOB_STATUS_LABELS[status].toLowerCase()}.`);
      },
      'We couldn’t update this job.',
    );

  const remind = (job: Job) =>
    act(
      job,
      async () => {
        const { result } = await sendReminder(job.id);
        const sent = [
          result.emails && `${result.emails} email${result.emails > 1 ? 's' : ''}`,
          result.texts && `${result.texts} text${result.texts > 1 ? 's' : ''}`,
        ].filter(Boolean);
        saved(
          { ...job, reminderSentAt: new Date().toISOString() },
          sent.length
            ? `Reminder sent to ${job.accountName}: ${sent.join(' and ')}.` +
                (result.failures.length ? ` Couldn’t reach ${result.failures.join(', ')}.` : '')
            : `${job.accountName} has no contact with an email or a mobile number.`,
        );
      },
      'We couldn’t send the reminder.',
    );

  async function voidJobInvoice(job: Job) {
    if (!job.invoice) return;
    const ok = await confirm(
      `Void the ${formatCents(job.invoice.amountCents)} invoice for ${job.accountName}? They won’t be able to pay it.`,
      { confirmLabel: 'Void invoice', danger: true },
    );
    if (!ok) return;
    const invoiceId = job.invoice.id;
    await act(
      job,
      async () => {
        await voidInvoice(invoiceId);
        saved({ ...job, invoice: null }, `Invoice for ${job.accountName} voided.`);
      },
      'We couldn’t void this invoice.',
    );
  }

  async function remove(job: Job) {
    const ok = await confirm(
      `Delete the ${SERVICE_LABELS[job.serviceType]} job for ${job.accountName}?`,
      {
        confirmLabel: 'Delete',
        danger: true,
      },
    );
    if (!ok) return;
    setDeletingId(job.id);
    await act(
      job,
      async () => {
        await deleteJob(job.id);
        setData((current) =>
          current ? { ...current, jobs: current.jobs.filter((j) => j.id !== job.id) } : current,
        );
        setEditing(null);
        setNotice(`Job for ${job.accountName} deleted.`);
      },
      'We couldn’t delete this job.',
    );
    setDeletingId(null);
  }

  const busy = editing !== null || busyId !== null;
  const title = technician ? 'My jobs' : 'Jobs';

  return (
    <div className="app-shell">
      <title>{`${title} | Lyra`}</title>
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>{title}</h1>
            <p>
              {technician
                ? 'Visits assigned to you, soonest first.'
                : 'Scheduled visits to accounts, and who’s doing them.'}
            </p>
          </div>
          {!technician && (
            <div className="page-actions">
              <ExportLink name="jobs" />
              <button
                className="btn btn-primary"
                disabled={data === null || busy}
                onClick={() => {
                  setNotice('');
                  setActionError('');
                  setEditing({ mode: 'create' });
                }}
              >
                Schedule job
              </button>
            </div>
          )}
        </div>
        <JobsViews />

        {notice && (
          <p className="notice" role="status">
            {notice}
            {weekLink && (
              <>
                {' '}
                <Link to={weekLink}>Back to the week</Link>
              </>
            )}
          </p>
        )}
        {actionError && (
          <p className="auth-error" role="alert">
            {actionError}
          </p>
        )}

        {editing?.mode === 'invoice' && (
          <EntityForm<{ amount: string; description: string }>
            key={`invoice-${editing.job.id}`}
            idPrefix="invoice"
            title={`Invoice ${editing.job.accountName} for ${SERVICE_LABELS[editing.job.serviceType]}`}
            fields={[
              {
                key: 'amount',
                label: 'Amount (USD)',
                type: 'number',
                step: '0.01',
                required: true,
              },
              { key: 'description', label: 'Description', required: true, wide: true },
            ]}
            initial={{ amount: '', description: '' }}
            submitLabel="Send invoice"
            onCancel={() => setEditing(null)}
            onSubmit={async (values) => {
              const { invoice } = await createInvoice({ jobId: editing.job.id, ...values });
              saved(
                {
                  ...editing.job,
                  invoice: { id: invoice.id, amountCents: invoice.amountCents, status: 'open' },
                },
                `Invoice for ${formatCents(invoice.amountCents)} sent to ${invoice.accountName}. They can pay it in their portal.`,
              );
            }}
          />
        )}

        {editing && editing.mode !== 'invoice' && (
          <EntityForm<JobFormValues>
            key={editing.mode === 'edit' ? editing.job.id : 'new'}
            idPrefix="job"
            title={
              editing.mode === 'edit'
                ? `${SERVICE_LABELS[editing.job.serviceType]} for ${editing.job.accountName}`
                : 'Schedule a job'
            }
            fields={fields}
            initial={initialValues()}
            submitLabel={editing.mode === 'edit' ? 'Save changes' : 'Schedule job'}
            onCancel={closeForm}
            onSubmit={async (values) => {
              if (editing.mode === 'edit') {
                saved((await updateJob(editing.job.id, toInput(values))).job, 'Job updated.');
              } else {
                const { job, booked } = await createJob(toInput(values));
                const fromWeek = Boolean(editing.day);
                saved(
                  job,
                  job.series
                    ? `Repeating visit set up for ${job.accountName}: ${describeSeries(job.series, formatDate).toLowerCase()}. ${booked} ${booked === 1 ? 'visit' : 'visits'} booked so far; more are added as time goes on.`
                    : `Job scheduled for ${job.accountName}.`,
                );
                if (fromWeek) setWeekLink(`/schedule?week=${mondayKey(job.scheduledAt)}`);
                // The rest of the series' visits.
                if (job.series) reload();
              }
            }}
          />
        )}
        {editing?.mode === 'edit' && editing.job.series && !technician && data && (
          <SeriesPanel
            key={`series-${editing.job.id}`}
            job={{ ...editing.job, series: editing.job.series }}
            technicians={data.technicians}
            onChanged={(message) => {
              setEditing(null);
              setActionError('');
              setNotice(message);
              reload();
            }}
          />
        )}

        {!technician && data && (
          <RequestQueue
            technicians={data.technicians}
            onScheduled={(job) =>
              setData((current) =>
                current ? { ...current, jobs: [...current.jobs, job].sort(byTime) } : current,
              )
            }
          />
        )}

        <div className="filters">
          <select
            aria-label="Show jobs"
            value={view}
            onChange={(e) => setView(e.target.value as View)}
          >
            {Object.entries(VIEW_LABELS).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          {!technician && (
            <select
              aria-label="Filter by technician"
              value={techFilter}
              onChange={(e) => setTechFilter(e.target.value)}
            >
              <option value="">All technicians</option>
              <option value="none">Not assigned</option>
              {(data?.technicians ?? []).map((t) => (
                <option key={t.id} value={String(t.id)}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {errorMessage ? (
          <div className="auth-error" role="alert">
            {errorMessage}{' '}
            <button className="btn btn-link" onClick={reload}>
              Retry
            </button>
          </div>
        ) : data === null ? (
          <p className="muted" role="status">
            Loading jobs…
          </p>
        ) : visible.length === 0 ? (
          <div className="customer-empty">
            <h2>{data.jobs.length === 0 ? 'No jobs yet' : 'No jobs match'}</h2>
            <p>
              {data.jobs.length > 0
                ? 'Try another filter.'
                : technician
                  ? 'Jobs the office assigns to you will appear here.'
                  : 'Schedule a job to send a technician to an account.'}
            </p>
          </div>
        ) : (
          <>
            <div className="customer-table-scroll" role="region" aria-label="Job list" tabIndex={0}>
              <table className="customer-table">
                <caption className="visually-hidden">{title}</caption>
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">Account</th>
                    <th scope="col">Trade</th>
                    {!technician && <th scope="col">Technician</th>}
                    <th scope="col">Status</th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((j) => (
                    <tr key={j.id}>
                      <td className="nowrap">{formatDateTime(j.scheduledAt)}</td>
                      <td>
                        {technician ? (
                          <b>{j.accountName}</b>
                        ) : (
                          <Link to={`/accounts/${j.accountId}`}>
                            <b>{j.accountName}</b>
                          </Link>
                        )}
                        {j.address && <small>{j.address}</small>}
                        {j.notes && <small className="job-notes">{j.notes}</small>}
                      </td>
                      <td>
                        {SERVICE_LABELS[j.serviceType]}
                        {j.series && !j.series.stopped && (
                          <small className="job-repeat">
                            <span aria-hidden="true">↻ </span>
                            {FREQUENCY_LABELS[j.series.frequency]}
                          </small>
                        )}
                      </td>
                      {!technician && (
                        <td>{j.technicianName ?? <span className="muted">—</span>}</td>
                      )}
                      <td>
                        <span className={`tag tag-job-${j.status}`}>
                          {JOB_STATUS_LABELS[j.status]}
                        </span>
                        {!technician && j.invoice && (
                          <small className={`invoice-${j.invoice.status}`}>
                            {formatCents(j.invoice.amountCents)}{' '}
                            {j.invoice.status === 'paid' ? 'paid' : 'unpaid'}
                          </small>
                        )}
                      </td>
                      <td>
                        <div className="customer-actions">
                          {technician && j.status === 'scheduled' && (
                            <button
                              className="btn"
                              disabled={busy}
                              onClick={() => setStatus(j, 'in_progress')}
                              aria-label={`Start the job for ${j.accountName}`}
                            >
                              Start
                            </button>
                          )}
                          {technician && j.status === 'in_progress' && (
                            <button
                              className="btn btn-primary"
                              disabled={busy}
                              onClick={() => setStatus(j, 'completed')}
                              aria-label={`Complete the job for ${j.accountName}`}
                            >
                              Complete
                            </button>
                          )}
                          <button
                            className="btn btn-link"
                            disabled={busy}
                            onClick={() => {
                              setNotice('');
                              setActionError('');
                              setEditing({ mode: 'edit', job: j });
                            }}
                            aria-label={`Edit the job for ${j.accountName}`}
                          >
                            {technician ? 'Notes' : 'Edit'}
                          </button>
                          {!technician && j.status === 'scheduled' && (
                            <button
                              className="btn btn-link"
                              disabled={busy}
                              onClick={() => remind(j)}
                              title={
                                j.reminderSentAt
                                  ? `Reminded ${formatDateTime(j.reminderSentAt)}`
                                  : undefined
                              }
                              aria-label={`Send ${j.accountName} a reminder`}
                            >
                              {j.reminderSentAt ? 'Remind again' : 'Send reminder'}
                            </button>
                          )}
                          {!technician && j.status === 'completed' && !j.invoice && (
                            <button
                              className="btn"
                              disabled={busy}
                              onClick={() => {
                                setNotice('');
                                setActionError('');
                                setEditing({ mode: 'invoice', job: j });
                              }}
                              aria-label={`Invoice ${j.accountName}`}
                            >
                              Invoice
                            </button>
                          )}
                          {!technician && j.invoice?.status === 'open' && (
                            <button
                              className="btn btn-link"
                              disabled={busy}
                              onClick={() => voidJobInvoice(j)}
                              aria-label={`Void the invoice for ${j.accountName}`}
                            >
                              Void invoice
                            </button>
                          )}
                          {!technician && (
                            <button
                              className="btn btn-danger"
                              disabled={busy}
                              onClick={() => remove(j)}
                              aria-label={`Delete the job for ${j.accountName}`}
                            >
                              {deletingId === j.id ? 'Deleting…' : 'Delete'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} noun="jobs" />
          </>
        )}
      </main>
    </div>
  );
}
