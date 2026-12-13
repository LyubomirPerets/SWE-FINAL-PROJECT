import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  deleteAccount,
  getAccount,
  renewAccount,
  setAccountServices,
  updateAccount,
} from '../api/accounts';
import { ApiError } from '../api/client';
import { createContact, deleteContact, listContacts, updateContact } from '../api/contacts';
import { createFile, deleteFile, listFiles } from '../api/files';
import { createInteraction, deleteInteraction, listAccountInteractions } from '../api/interactions';
import { createJob, listJobs, listTechnicians } from '../api/jobs';
import { sendText } from '../api/messages';
import { listQuotes } from '../api/quotes';
import { listServices } from '../api/services';
import { AppHeader } from '../components/AppHeader';
import { useShowMore } from '../components/ShowMore';
import { EntityForm } from '../components/EntityForm';
import { HistoryList } from '../components/history/HistoryList';
import { QuoteTag } from '../components/quotes/QuoteParts';
import { TextForm } from '../components/TextForm';
import { ACCOUNT_FIELDS, toFormValues, type FieldDef } from '../lib/forms';
import { useAuth } from '../hooks/useAuth';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import {
  ACCOUNT_STATUS_LABELS,
  INTERACTION_LABELS,
  cityLine,
  formatDate,
  formatDateTime,
  formatPrice,
  type Account,
  type Contact,
  type ContactInput,
  type FileInput,
  type InteractionType,
} from '../types/crm';
import { SERVICE_LABELS } from '../types/customer';
import {
  FREQUENCY_LABELS,
  JOB_STATUS_LABELS,
  REPEAT_FIELDS,
  describeSeries,
  formatCents,
  fromLocalInput,
  repeatFromForm,
  type Job,
} from '../types/jobs';
import './DashboardPage.css';
import './CrmPages.css';

const CONTACT_FIELDS: FieldDef[] = [
  { key: 'firstName', label: 'First name', required: true },
  { key: 'lastName', label: 'Last name', required: true },
  { key: 'emailAddress', label: 'Email', type: 'email' },
  { key: 'phone', label: 'Phone', type: 'tel' },
  { key: 'address1', label: 'Address line 1' },
  { key: 'address2', label: 'Address line 2' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'zipcode', label: 'ZIP code' },
];
const CONTACT_KEYS = [
  'firstName',
  'lastName',
  'emailAddress',
  'phone',
  'address1',
  'address2',
  'city',
  'state',
  'zipcode',
] as const;

const FILE_FIELDS: FieldDef[] = [
  { key: 'fileName', label: 'File name', required: true },
  { key: 'url', label: 'Link', type: 'url', required: true },
  { key: 'description', label: 'Description', wide: true },
];

/** Asks first, guards against double clicks, and reports failures. */
function useConfirmDelete(setError: (message: string) => void) {
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const busy = useRef(false);
  const confirm = useConfirm();
  async function run(id: number, label: string, action: () => Promise<void>) {
    if (busy.current) return false;
    const ok = await confirm(`Delete ${label}? This can’t be undone.`, {
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return false;
    busy.current = true;
    setDeletingId(id);
    setError('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `We couldn’t delete ${label}.`);
      return false;
    } finally {
      busy.current = false;
      setDeletingId(null);
    }
  }
  return { deletingId, run };
}

type ActivityKey = 'all' | 'jobs' | 'quotes' | 'log' | 'history';
const ACTIVITY: { key: ActivityKey; label: string; staffOnly?: boolean }[] = [
  { key: 'all', label: 'All' },
  { key: 'jobs', label: 'Jobs' },
  { key: 'quotes', label: 'Quotes', staffOnly: true },
  { key: 'log', label: 'Log' },
  { key: 'history', label: 'History', staffOnly: true },
];

export function AccountDetailPage() {
  const id = Number(useParams().id);
  const auth = useAuth();
  const navigate = useNavigate();
  const canEdit = auth.user?.role === 'associate' || auth.user?.role === 'manager';

  const account = useLoad(
    (signal) => getAccount(id, signal).then((r) => r.account),
    id,
    'We couldn’t load this account. Try again.',
  );
  const contacts = useLoad(
    (signal) => listContacts(id, signal).then((r) => r.contacts),
    id,
    'We couldn’t load contacts.',
  );
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState('');
  const [pageError, setPageError] = useState('');
  // Bumped when contacts change, so the interaction log refetches (deleting a contact
  // deletes its interactions).
  const [interactionsVersion, setInteractionsVersion] = useState(0);
  const del = useConfirmDelete(setPageError);
  const confirm = useConfirm();
  const [renewing, setRenewing] = useState(false);
  const [activity, setActivity] = useState<ActivityKey>('all');
  const shows = (key: ActivityKey) => activity === 'all' || activity === key;

  const a = account.data;
  if (!Number.isInteger(id) || id <= 0 || account.error?.status === 404) {
    return (
      <Shell title="Account not found">
        <div className="customer-empty">
          <h2>Account not found</h2>
          <p>It may have been deleted.</p>
          <Link className="btn" to="/accounts">
            Back to accounts
          </Link>
        </div>
      </Shell>
    );
  }
  if (account.errorMessage) {
    return (
      <Shell title="Account">
        <div className="auth-error" role="alert">
          {account.errorMessage}{' '}
          <button className="btn btn-link" onClick={account.reload}>
            Retry
          </button>
        </div>
      </Shell>
    );
  }
  if (!a) {
    return (
      <Shell title="Account">
        <p className="muted" role="status">
          Loading account…
        </p>
      </Shell>
    );
  }

  const setAccount = (next: Account) => account.setData(next);
  const contactList = contacts.data ?? [];

  function contactsChanged(next: Contact[]) {
    contacts.setData(next);
    setAccount({ ...a!, contactCount: next.length });
    setInteractionsVersion((v) => v + 1);
  }

  return (
    <Shell title={a.name}>
      <p className="breadcrumb">
        <Link to="/accounts">Accounts</Link> / {a.name}
      </p>
      <div className="page-title">
        <div>
          <div className="title-line">
            <h1>{a.name}</h1>
            <span className={`tag ${a.isBusiness ? 'tag-business' : 'tag-individual'}`}>
              {a.isBusiness ? 'Business' : 'Individual'}
            </span>
          </div>
          <p>
            {[a.address1, a.address2, cityLine(a)].filter(Boolean).join(' · ') ||
              'No address on file'}
          </p>
        </div>
        {canEdit && (
          <button
            className="btn"
            disabled={editing || del.deletingId !== null}
            onClick={() => {
              setNotice('');
              setEditing(true);
            }}
          >
            Edit account
          </button>
        )}
      </div>

      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {pageError && (
        <p className="auth-error" role="alert">
          {pageError}
        </p>
      )}

      {editing && (
        <EntityForm
          idPrefix="account"
          title={`Edit ${a.name}`}
          fields={ACCOUNT_FIELDS}
          initial={{
            ...toFormValues(a, [
              'name',
              'address1',
              'address2',
              'city',
              'state',
              'zipcode',
              'startDate',
              'endDate',
            ] as const),
            isBusiness: a.isBusiness,
            status: a.status,
          }}
          submitLabel="Save changes"
          onCancel={() => setEditing(false)}
          disabled={del.deletingId !== null}
          extraActions={
            <button
              type="button"
              className="btn btn-danger"
              onClick={async () => {
                const ok = await del.run(
                  a.id,
                  `${a.name} and all its contacts, files and interactions`,
                  () => deleteAccount(a.id),
                );
                if (ok) await navigate('/accounts', { replace: true });
              }}
            >
              {del.deletingId === a.id ? 'Deleting…' : 'Delete account'}
            </button>
          }
          onSubmit={async (values) => {
            const { account: next } = await updateAccount(a.id, values);
            setAccount(next);
            setEditing(false);
            setNotice(`${next.name} updated.`);
          }}
        />
      )}

      <div className="account-layout">
        <div className="account-facts">
          <section className="crm-section" aria-labelledby="section-contract">
            <div className="crm-section-head">
              <h2 id="section-contract">Contract</h2>
            </div>
            <dl className="facts">
              <dt>Status</dt>
              <dd>
                <span className={`tag tag-account-${a.status}`}>
                  {ACCOUNT_STATUS_LABELS[a.status]}
                </span>
              </dd>
              <dt>Started</dt>
              <dd>{formatDate(a.startDate)}</dd>
              <dt>Ends</dt>
              <dd>{formatDate(a.endDate)}</dd>
            </dl>
            {canEdit && (
              <button
                className="btn btn-link"
                disabled={renewing || editing || del.deletingId !== null}
                onClick={async () => {
                  const ok = await confirm(`Renew ${a.name} for another year?`, {
                    confirmLabel: 'Renew',
                  });
                  if (!ok) return;
                  setRenewing(true);
                  setPageError('');
                  try {
                    const { account: next } = await renewAccount(a.id);
                    setAccount(next);
                    setNotice(`${next.name} renewed through ${formatDate(next.endDate)}.`);
                  } catch (err) {
                    setPageError(
                      err instanceof ApiError ? err.message : 'We couldn’t renew this account.',
                    );
                  } finally {
                    setRenewing(false);
                  }
                }}
              >
                {renewing ? 'Renewing…' : 'Renew for 1 year'}
              </button>
            )}
          </section>
          <ServicesSection account={a} canEdit={canEdit} onSaved={setAccount} />
          <ContactsSection
            accountId={a.id}
            canEdit={canEdit}
            contacts={contacts.data}
            loadError={contacts.errorMessage}
            onReload={contacts.reload}
            onChange={contactsChanged}
            onTexted={() => {
              setInteractionsVersion((v) => v + 1);
              setNotice('Text sent and saved to the interaction log.');
            }}
          />
          <FilesSection accountId={a.id} canEdit={canEdit} />
        </div>
        <div className="account-activity">
          <div className="activity-filter" role="group" aria-label="Show on this account">
            {ACTIVITY.filter((f) => canEdit || !f.staffOnly).map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={activity === f.key}
                onClick={() => setActivity(f.key)}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div hidden={!shows('jobs')}>
            <JobsSection accountId={a.id} accountName={a.name} canEdit={canEdit} />
          </div>
          <div hidden={!shows('quotes')}>{canEdit && <QuotesSection accountId={a.id} />}</div>
          <div hidden={!shows('log')}>
            <InteractionsSection
              key={interactionsVersion}
              accountId={a.id}
              contacts={contactList}
              canDelete={canEdit}
            />
          </div>
          <div hidden={!shows('history')}>
            {canEdit && (
              <Section title="History" wide>
                <HistoryList key={a.updatedAt} query={{ accountId: a.id }} />
              </Section>
            )}
          </div>
        </div>
      </div>
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="app-shell">
      <title>{`${title} | Lyra`}</title>
      <AppHeader />
      <main className="app-main">{children}</main>
    </div>
  );
}

function Section({
  title,
  action,
  children,
  wide = false,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const id = `section-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <section className={`crm-section${wide ? ' crm-wide' : ''}`} aria-labelledby={id}>
      <div className="crm-section-head">
        <h2 id={id}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function ServicesSection({
  account,
  canEdit,
  onSaved,
}: {
  account: Account;
  canEdit: boolean;
  onSaved: (account: Account) => void;
}) {
  const [editing, setEditing] = useState(false);
  const catalog = useLoad(
    (signal) => (editing ? listServices(signal).then((r) => r.services) : Promise.resolve(null)),
    editing,
    'We couldn’t load the service catalog.',
  );
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const total = account.services.reduce((sum, s) => sum + s.price, 0);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    try {
      onSaved((await setAccountServices(account.id, [...selected])).account);
      setEditing(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'We couldn’t save the services.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Section
      title="Services"
      action={
        canEdit &&
        !editing && (
          <button
            className="btn btn-link"
            onClick={() => {
              setSelected(new Set(account.services.map((s) => s.id)));
              setError('');
              setEditing(true);
            }}
          >
            Change
          </button>
        )
      }
    >
      {editing ? (
        <form onSubmit={save} aria-label="Choose services">
          {catalog.errorMessage ? (
            <p className="auth-error" role="alert">
              {catalog.errorMessage}
            </p>
          ) : catalog.data === null ? (
            <p className="muted" role="status">
              Loading services…
            </p>
          ) : catalog.data.length === 0 ? (
            <p className="muted">
              No services in the catalog yet. <Link to="/services">Add one</Link>.
            </p>
          ) : (
            <fieldset className="check-list" disabled={pending}>
              <legend className="visually-hidden">Services for {account.name}</legend>
              {catalog.data.map((s) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    checked={selected.has(s.id)}
                    onChange={(e) =>
                      setSelected((cur) => {
                        const next = new Set(cur);
                        if (e.target.checked) next.add(s.id);
                        else next.delete(s.id);
                        return next;
                      })
                    }
                  />
                  <span>{s.name}</span>
                  <span className="muted">{formatPrice(s.price)}</span>
                </label>
              ))}
            </fieldset>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <span className="spacer" />
            <button type="button" className="btn" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={pending || !catalog.data}>
              {pending ? 'Saving…' : 'Save services'}
            </button>
          </div>
        </form>
      ) : account.services.length === 0 ? (
        <p className="muted">No services yet.</p>
      ) : (
        <ul className="plain-list">
          {account.services.map((s) => (
            <li key={s.id}>
              <span>{s.name}</span>
              <span className="muted">{formatPrice(s.price)}</span>
            </li>
          ))}
          <li className="list-total">
            <span>Total</span>
            <span>{formatPrice(total)}</span>
          </li>
        </ul>
      )}
    </Section>
  );
}

interface JobForm {
  serviceType: string;
  scheduledAt: string;
  assignedTo: string;
  repeat: string;
  endsOn: string;
  notes: string;
}

/** This account's visits, and a form to schedule one without leaving the account. */
function JobsSection({
  accountId,
  accountName,
  canEdit,
}: {
  accountId: number;
  accountName: string;
  canEdit: boolean;
}) {
  const jobs = useLoad(
    (signal) => listJobs(signal, accountId).then((r) => r.jobs),
    accountId,
    'We couldn’t load jobs.',
  );
  // Only the office schedules jobs, and only the office may list technicians.
  const technicians = useLoad(
    (signal) =>
      canEdit ? listTechnicians(signal).then((r) => r.technicians) : Promise.resolve([]),
    canEdit,
    'We couldn’t load technicians.',
  );
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');

  const fields: FieldDef[] = [
    { key: 'serviceType', label: 'Trade', type: 'select', options: SERVICE_LABELS },
    { key: 'scheduledAt', label: 'When', type: 'datetime-local', required: true },
    {
      key: 'assignedTo',
      label: 'Technician',
      type: 'select',
      options: {
        '': 'Not assigned yet',
        ...Object.fromEntries((technicians.data ?? []).map((t) => [String(t.id), t.name])),
      },
    },
    ...REPEAT_FIELDS,
    { key: 'notes', label: 'Notes', type: 'textarea', wide: true },
  ];

  // Soonest open visit first, then everything already done.
  const open = (j: Job) => j.status === 'scheduled' || j.status === 'in_progress';
  const list = [...(jobs.data ?? [])].sort(
    (x, y) =>
      Number(open(y)) - Number(open(x)) ||
      (open(x) ? 1 : -1) * x.scheduledAt.localeCompare(y.scheduledAt),
  );
  const capped = useShowMore(list, 6, 'jobs');

  return (
    <Section
      title="Jobs"
      wide
      action={
        canEdit && (
          <button
            className="btn btn-link"
            disabled={jobs.data === null || technicians.data === null || adding}
            onClick={() => {
              setNotice('');
              setAdding(true);
            }}
          >
            Schedule job
          </button>
        )
      }
    >
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {adding && (
        <EntityForm<JobForm>
          idPrefix="account-job"
          title={`Schedule a job for ${accountName}`}
          fields={fields}
          initial={{
            serviceType: 'hvac',
            scheduledAt: '',
            assignedTo: '',
            repeat: '',
            endsOn: '',
            notes: '',
          }}
          submitLabel="Schedule job"
          onCancel={() => setAdding(false)}
          onSubmit={async (v) => {
            const { job, booked } = await createJob({
              accountId,
              serviceType: v.serviceType,
              scheduledAt: fromLocalInput(v.scheduledAt),
              assignedTo: v.assignedTo ? Number(v.assignedTo) : null,
              notes: v.notes,
              repeat: repeatFromForm(v),
            });
            setAdding(false);
            if (job.series) {
              // The series booked more than this one visit.
              jobs.reload();
              setNotice(
                `${SERVICE_LABELS[job.serviceType]} visits set up, ${describeSeries(job.series, formatDate).toLowerCase()}, starting ${formatDateTime(job.scheduledAt)}. ${booked} booked so far.`,
              );
            } else {
              jobs.setData((cur) => [...(cur ?? []), job]);
              setNotice(
                `${SERVICE_LABELS[job.serviceType]} visit scheduled for ${formatDateTime(job.scheduledAt)}.`,
              );
            }
          }}
        />
      )}
      {jobs.errorMessage || technicians.errorMessage ? (
        <p className="auth-error" role="alert">
          {jobs.errorMessage || technicians.errorMessage}{' '}
          <button
            className="btn btn-link"
            onClick={() => {
              jobs.reload();
              technicians.reload();
            }}
          >
            Retry
          </button>
        </p>
      ) : jobs.data === null ? (
        <p className="muted" role="status">
          Loading jobs…
        </p>
      ) : list.length === 0 ? (
        <p className="muted">No jobs yet.</p>
      ) : (
        <div className="customer-table-scroll" role="region" aria-label="Jobs" tabIndex={0}>
          <table className="customer-table compact">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Trade</th>
                <th scope="col">Technician</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {capped.shown.map((j) => (
                <tr key={j.id}>
                  <td className="nowrap">
                    {formatDateTime(j.scheduledAt)}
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
                  <td>{j.technicianName ?? <span className="muted">—</span>}</td>
                  <td>
                    <span className={`tag tag-job-${j.status}`}>{JOB_STATUS_LABELS[j.status]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {capped.toggle}
        </div>
      )}
      {canEdit && list.length > 0 && (
        <p className="muted">
          Edit, invoice or send reminders from <Link to="/jobs">Jobs</Link>.
        </p>
      )}
    </Section>
  );
}

/** The account's quotes, newest first; writing and answering them happens on /quotes. */
function QuotesSection({ accountId }: { accountId: number }) {
  const quotes = useLoad(
    (signal) => listQuotes({ accountId }, signal).then((r) => r.quotes),
    accountId,
    'We couldn’t load quotes.',
  );
  const cappedQuotes = useShowMore(quotes.data ?? [], 5, 'quotes');
  return (
    <Section
      title="Quotes"
      wide
      action={
        <Link className="btn btn-link" to={`/quotes?for=account:${accountId}`}>
          New quote
        </Link>
      }
    >
      {quotes.errorMessage ? (
        <p className="auth-error" role="alert">
          {quotes.errorMessage}{' '}
          <button className="btn btn-link" onClick={quotes.reload}>
            Retry
          </button>
        </p>
      ) : quotes.data === null ? (
        <p className="muted" role="status">
          Loading quotes…
        </p>
      ) : quotes.data.length === 0 ? (
        <p className="muted">No quotes yet.</p>
      ) : (
        <div className="customer-table-scroll" role="region" aria-label="Quotes" tabIndex={0}>
          <table className="customer-table compact">
            <thead>
              <tr>
                <th scope="col">Quote</th>
                <th scope="col">Total</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {cappedQuotes.shown.map((q) => (
                <tr key={q.id}>
                  <td>
                    <Link to={`/quotes?quote=${q.id}`}>{q.title}</Link>
                    <small className="job-notes">
                      {q.number} · {SERVICE_LABELS[q.serviceType]}
                    </small>
                  </td>
                  <td className="nowrap">{formatCents(q.totalCents)}</td>
                  <td>
                    <QuoteTag status={q.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cappedQuotes.toggle}
        </div>
      )}
    </Section>
  );
}

type ContactEditing = { mode: 'create' } | { mode: 'edit'; contact: Contact } | null;

function ContactsSection({
  accountId,
  canEdit,
  contacts,
  loadError,
  onReload,
  onChange,
  onTexted,
}: {
  accountId: number;
  canEdit: boolean;
  contacts: Contact[] | null;
  loadError: string;
  onReload: () => void;
  onChange: (contacts: Contact[]) => void;
  /** After a text, which is logged as an interaction. */
  onTexted: () => void;
}) {
  const [editing, setEditing] = useState<ContactEditing>(null);
  const [texting, setTexting] = useState<Contact | null>(null);
  const [error, setError] = useState('');
  const del = useConfirmDelete(setError);
  const list = contacts ?? [];
  const busy = editing !== null || del.deletingId !== null;

  function saved(contact: Contact) {
    onChange(
      list.some((c) => c.id === contact.id)
        ? list.map((c) => (c.id === contact.id ? contact : c))
        : [...list, contact],
    );
    setEditing(null);
  }

  return (
    <Section
      title="Contacts"
      wide
      action={
        canEdit && (
          <button
            className="btn btn-link"
            disabled={contacts === null || busy}
            onClick={() => setEditing({ mode: 'create' })}
          >
            Add contact
          </button>
        )
      }
    >
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {editing && (
        <EntityForm<ContactInput>
          key={editing.mode === 'edit' ? editing.contact.id : 'new'}
          idPrefix="contact"
          title={
            editing.mode === 'edit'
              ? `Edit ${editing.contact.firstName} ${editing.contact.lastName}`
              : 'New contact'
          }
          fields={CONTACT_FIELDS}
          initial={
            editing.mode === 'edit'
              ? toFormValues(editing.contact, CONTACT_KEYS)
              : toFormValues({} as Record<(typeof CONTACT_KEYS)[number], null>, CONTACT_KEYS)
          }
          submitLabel={editing.mode === 'edit' ? 'Save changes' : 'Add contact'}
          onCancel={() => setEditing(null)}
          disabled={del.deletingId !== null}
          extraActions={
            editing.mode === 'edit' && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  const c = editing.contact;
                  const ok = await del.run(
                    c.id,
                    `${c.firstName} ${c.lastName} and their interaction history`,
                    () => deleteContact(c.id),
                  );
                  if (!ok) return;
                  setEditing(null);
                  onChange(list.filter((x) => x.id !== c.id));
                }}
              >
                {del.deletingId === editing.contact.id ? 'Deleting…' : 'Delete contact'}
              </button>
            )
          }
          onSubmit={async (values) => {
            saved(
              editing.mode === 'edit'
                ? (await updateContact(editing.contact.id, values)).contact
                : (await createContact(accountId, values)).contact,
            );
          }}
        />
      )}
      {texting && (
        <TextForm
          key={texting.id}
          name={`${texting.firstName} ${texting.lastName}`}
          phone={texting.phone ?? ''}
          send={(body) => sendText({ contactId: texting.id }, body)}
          onDone={() => {
            setTexting(null);
            onTexted();
          }}
          onCancel={() => setTexting(null)}
        />
      )}
      {loadError ? (
        <p className="auth-error" role="alert">
          {loadError}{' '}
          <button className="btn btn-link" onClick={onReload}>
            Retry
          </button>
        </p>
      ) : contacts === null ? (
        <p className="muted" role="status">
          Loading contacts…
        </p>
      ) : list.length === 0 ? (
        <p className="muted">No contacts yet.</p>
      ) : (
        <ul className="fact-list" aria-label="Contacts">
          {list.map((c) => {
            const name = `${c.firstName} ${c.lastName}`;
            return (
              <li key={c.id}>
                <div className="fact-list-head">
                  <b>{name}</b>
                  {canEdit && (
                    <span className="customer-actions">
                      {c.phone && (
                        <button
                          className="btn btn-link"
                          disabled={busy}
                          onClick={() => setTexting(c)}
                          aria-label={`Text ${name}`}
                        >
                          Text
                        </button>
                      )}
                      <button
                        className="btn btn-link"
                        disabled={busy}
                        onClick={() => setEditing({ mode: 'edit', contact: c })}
                        aria-label={`Edit ${name}`}
                      >
                        Edit
                      </button>
                    </span>
                  )}
                </div>
                {c.emailAddress && <a href={`mailto:${c.emailAddress}`}>{c.emailAddress}</a>}
                {c.phone && <a href={`tel:${c.phone}`}>{c.phone}</a>}
                {cityLine(c) && <small>{cityLine(c)}</small>}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function InteractionsSection({
  accountId,
  contacts,
  canDelete,
}: {
  accountId: number;
  contacts: Contact[];
  canDelete: boolean;
}) {
  const log = useLoad(
    (signal) => listAccountInteractions(accountId, signal).then((r) => r.interactions),
    accountId,
    'We couldn’t load the interaction log.',
  );
  const [contactId, setContactId] = useState('');
  const [type, setType] = useState<InteractionType>('call');
  const [notes, setNotes] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const del = useConfirmDelete(setError);
  const chosen = contactId || String(contacts[0]?.id ?? '');
  const cappedLog = useShowMore(log.data ?? [], 8, 'entries');

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending || !chosen) return;
    setPending(true);
    setError('');
    try {
      const { interaction } = await createInteraction({ contactId: Number(chosen), type, notes });
      log.setData((cur) => [interaction, ...(cur ?? [])]);
      setNotes('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'We couldn’t log this interaction.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Section title="Interaction log" wide>
      {contacts.length === 0 ? (
        <p className="muted">Add a contact to start logging calls, emails and visits.</p>
      ) : (
        <form className="log-form" onSubmit={submit} aria-label="Log an interaction">
          <fieldset disabled={pending}>
            <select
              aria-label="Contact"
              value={chosen}
              onChange={(e) => setContactId(e.target.value)}
            >
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.firstName} {c.lastName}
                </option>
              ))}
            </select>
            <select
              aria-label="Interaction type"
              value={type}
              onChange={(e) => setType(e.target.value as InteractionType)}
            >
              {Object.entries(INTERACTION_LABELS).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
            <input
              aria-label="Notes"
              placeholder="What happened?"
              value={notes}
              maxLength={5000}
              onChange={(e) => setNotes(e.target.value)}
            />
            <button type="submit" className="btn btn-primary">
              {pending ? 'Logging…' : 'Log'}
            </button>
          </fieldset>
        </form>
      )}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {log.errorMessage ? (
        <p className="auth-error" role="alert">
          {log.errorMessage}{' '}
          <button className="btn btn-link" onClick={log.reload}>
            Retry
          </button>
        </p>
      ) : log.data === null ? (
        <p className="muted" role="status">
          Loading interactions…
        </p>
      ) : log.data.length === 0 ? (
        <p className="muted">Nothing logged yet.</p>
      ) : (
        <>
          <ol className="timeline">
            {cappedLog.shown.map((i) => (
              <li key={i.id}>
                <span className={`tag tag-type tag-${i.type}`}>{INTERACTION_LABELS[i.type]}</span>
                <div>
                  <p>
                    <b>{i.contactName}</b>
                    <time dateTime={i.createdAt}>{formatDateTime(i.createdAt)}</time>
                  </p>
                  {i.notes && <p className="timeline-notes">{i.notes}</p>}
                </div>
                {canDelete && (
                  <button
                    className="btn btn-link btn-link-danger"
                    disabled={del.deletingId !== null}
                    aria-label={`Delete ${INTERACTION_LABELS[i.type].toLowerCase()} with ${i.contactName}`}
                    onClick={async () => {
                      const ok = await del.run(i.id, 'this log entry', () =>
                        deleteInteraction(i.id),
                      );
                      if (ok) log.setData((cur) => cur?.filter((x) => x.id !== i.id) ?? null);
                    }}
                  >
                    {del.deletingId === i.id ? 'Deleting…' : 'Delete'}
                  </button>
                )}
              </li>
            ))}
          </ol>
          {cappedLog.toggle}
        </>
      )}
    </Section>
  );
}

function FilesSection({ accountId, canEdit }: { accountId: number; canEdit: boolean }) {
  const files = useLoad(
    (signal) => listFiles(accountId, signal).then((r) => r.files),
    accountId,
    'We couldn’t load files.',
  );
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const del = useConfirmDelete(setError);
  const EMPTY_FILE: FileInput = { fileName: '', url: '', description: '' };

  return (
    <Section
      title="Files"
      wide
      action={
        canEdit && (
          <button
            className="btn btn-link"
            disabled={files.data === null || adding}
            onClick={() => setAdding(true)}
          >
            Add file link
          </button>
        )
      }
    >
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {adding && (
        <EntityForm
          idPrefix="file"
          title="New file link"
          fields={FILE_FIELDS}
          initial={EMPTY_FILE}
          submitLabel="Add file"
          onCancel={() => setAdding(false)}
          onSubmit={async (values) => {
            const { file } = await createFile(accountId, values);
            files.setData((cur) => [file, ...(cur ?? [])]);
            setAdding(false);
          }}
        />
      )}
      {files.errorMessage ? (
        <p className="auth-error" role="alert">
          {files.errorMessage}{' '}
          <button className="btn btn-link" onClick={files.reload}>
            Retry
          </button>
        </p>
      ) : files.data === null ? (
        <p className="muted" role="status">
          Loading files…
        </p>
      ) : files.data.length === 0 ? (
        <p className="muted">No files yet.</p>
      ) : (
        <ul className="plain-list file-list">
          {files.data.map((f) => (
            <li key={f.id}>
              <div>
                <a href={f.url} target="_blank" rel="noopener noreferrer">
                  {f.fileName}
                </a>
                {f.description && <small className="muted">{f.description}</small>}
              </div>
              {canEdit && (
                <button
                  className="btn btn-link btn-link-danger"
                  disabled={del.deletingId !== null}
                  aria-label={`Delete ${f.fileName}`}
                  onClick={async () => {
                    const ok = await del.run(f.id, f.fileName, () => deleteFile(f.id));
                    if (ok) files.setData((cur) => cur?.filter((x) => x.id !== f.id) ?? null);
                  }}
                >
                  {del.deletingId === f.id ? 'Deleting…' : 'Delete'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
