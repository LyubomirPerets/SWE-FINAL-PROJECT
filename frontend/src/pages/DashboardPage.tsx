import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, type FieldErrors } from '../api/client';
import { Link } from 'react-router';
import {
  convertCustomer,
  createCustomer,
  deleteCustomer,
  listCustomers,
  setCustomerStatus,
  setFollowUp,
  updateCustomer,
} from '../api/customers';
import { AppHeader } from '../components/AppHeader';
import { HistoryList } from '../components/history/HistoryList';
import { LeadQuotes, type ScheduledFromQuote } from '../components/quotes/LeadQuotes';
import { formatDateTime } from '../types/crm';
import { ExportLink } from '../components/ExportLink';
import { useAuth } from '../hooks/useAuth';
import { useConfirm } from '../hooks/useConfirm';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import {
  CONTACT_LABELS,
  EDITABLE_STATUS_LABELS,
  SERVICE_LABELS,
  STATUS_LABELS,
  type ContactMethod,
  type Customer,
  type CustomerInput,
  type CustomerStatus,
  type ServiceType,
} from '../types/customer';
import './DashboardPage.css';
import './CrmPages.css';

const EMPTY: CustomerInput = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  address: '',
  service: 'hvac',
  status: 'lead',
  preferredContact: 'text',
  followUpDate: '',
  notes: '',
};

function toInput(c: Customer): CustomerInput {
  return {
    firstName: c.firstName,
    lastName: c.lastName,
    email: c.email ?? '',
    phone: c.phone ?? '',
    address: c.address ?? '',
    service: c.service,
    // A converted customer's stage can't change, so the form leaves it out.
    status: c.status === 'converted' ? undefined : c.status,
    preferredContact: c.preferredContact,
    followUpDate: c.followUpDate ?? '',
    notes: c.notes ?? '',
  };
}

function formatDate(isoDate: string) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

const DELETE = { confirmLabel: 'Delete', danger: true };

/** A tel: link for click-to-dial: "(704) 555-0100" -> "tel:7045550100". */
const telHref = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/** Today on this device, as YYYY-MM-DD, to compare with follow-up dates. */
function localToday(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Nov 19", with the year only when it isn't this year. */
function shortDate(isoDate: string) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: y === new Date().getFullYear() ? undefined : 'numeric',
  });
}

/** Open leads whose follow-up date is today or already past. */
const isDue = (c: Customer, today: string) =>
  (c.status === 'lead' || c.status === 'opportunity') &&
  c.followUpDate !== null &&
  c.followUpDate <= today;

// Leads have no row button: they're qualified from the Stage field in their form.
type Advanceable = Extract<CustomerStatus, 'opportunity' | 'lost'>;
const ADVANCE_LABELS: Record<Advanceable, string> = {
  opportunity: 'Convert to account',
  lost: 'Reopen',
};
// The buttons' accessible names: "Convert Dana Whitfield", not "Convert to account Dana…".
const ADVANCE_VERBS: Record<Advanceable, string> = {
  opportunity: 'Convert',
  lost: 'Reopen',
};

type Editing = { mode: 'create' } | { mode: 'edit'; customer: Customer } | null;

/**
 * The pipeline is drawn on Lyra's own stars, as on the landing page: a lead is Sulafat, an
 * opportunity Sheliak, an account Vega, rising left to right; lost falls away on a dashed line.
 * x and y are percentages of the strip.
 */
const STAGES: {
  status: CustomerStatus;
  label: string;
  hint: string;
  star: string;
  x: number;
  y: number;
}[] = [
  {
    status: 'lead',
    label: 'Leads',
    hint: 'New interest, not yet qualified',
    star: 'Sulafat',
    x: 0,
    y: 70,
  },
  {
    status: 'opportunity',
    label: 'Opportunities',
    hint: 'Qualified, quote in progress',
    star: 'Sheliak',
    x: 33,
    y: 46,
  },
  { status: 'converted', label: 'Converted', hint: 'Now an account', star: 'Vega', x: 64, y: 24 },
  { status: 'lost', label: 'Lost', hint: 'Went elsewhere or went quiet', star: '', x: 88, y: 66 },
];
const [LEAD_STAR, OPP_STAR, VEGA, LOST_STAR] = STAGES;

/** A star's size from its count, so the busiest stage shines brightest. */
function starSize(count: number, max: number) {
  return Math.round(6 + 8 * Math.sqrt(max > 0 ? count / max : 0));
}

export function DashboardPage() {
  const auth = useAuth();
  const confirm = useConfirm();
  const canEdit = auth.user?.role === 'associate' || auth.user?.role === 'manager';
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<CustomerStatus | ''>('');
  const [service, setService] = useState<ServiceType | ''>('');
  const [dueOnly, setDueOnly] = useState(false);
  const [snoozingId, setSnoozingId] = useState<number | null>(null);
  const today = localToday();
  const [editing, setEditing] = useState<Editing>(null);
  const [notice, setNotice] = useState('');
  const [noticeLink, setNoticeLink] = useState<{ to: string; label: string } | null>(null);
  const [advancingId, setAdvancingId] = useState<number | null>(null);
  const advancing = useRef(false);
  const [deleteError, setDeleteError] = useState('');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const deleting = useRef(false);
  // A lead just qualified into an opportunity: shown in the Opportunities view and highlighted.
  const [qualifiedId, setQualifiedId] = useState<number | null>(null);
  // Set until the list has turned to the page holding `qualifiedId`.
  const [findQualified, setFindQualified] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listCustomers(controller.signal).then(
      (res) => {
        if (controller.signal.aborted) return;
        setCustomers(res.customers);
        setLoadError('');
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(
          err instanceof ApiError ? err.message : 'We couldn’t load customers. Try again.',
        );
      },
    );
    return () => controller.abort();
  }, [reloadKey]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown = (customers ?? []).filter((c) => {
      const haystack = [c.firstName, c.lastName, c.email, c.phone, c.address]
        .join(' ')
        .toLowerCase();
      return (
        (!q || haystack.includes(q)) &&
        (!status || c.status === status) &&
        (!service || c.service === service) &&
        (!dueOnly || isDue(c, today))
      );
    });
    // Due follow-ups: the longest-waiting first.
    return dueOnly
      ? shown.sort((a, b) => a.followUpDate!.localeCompare(b.followUpDate!) || a.id - b.id)
      : shown;
  }, [customers, query, status, service, dueOnly, today]);
  const pagination = usePagination(visible, `${query}|${status}|${service}|${dueOnly}`);
  if (findQualified) {
    setFindQualified(false);
    const index = visible.findIndex((c) => c.id === qualifiedId);
    if (index >= 0) pagination.setPage(Math.floor(index / pagination.pageSize) + 1);
  }

  const due = (customers ?? []).filter((c) => isDue(c, today));
  const stageCounts: Record<CustomerStatus, number> = {
    lead: 0,
    opportunity: 0,
    converted: 0,
    lost: 0,
  };
  for (const c of customers ?? []) stageCounts[c.status] += 1;
  const overdue = due.filter((c) => c.followUpDate! < today).length;

  // Pushes a due follow-up out a week, for "called, no answer, try again later".
  async function snooze(customer: Customer) {
    if (snoozingId !== null) return;
    setSnoozingId(customer.id);
    setDeleteError('');
    try {
      const { customer: updated } = await setFollowUp(customer.id, localToday(7));
      setCustomers((current) => current?.map((c) => (c.id === updated.id ? updated : c)) ?? null);
      setNoticeLink(null);
      setNotice(
        `Next follow-up with ${updated.firstName} ${updated.lastName}: ${formatDate(updated.followUpDate!)}.`,
      );
    } catch (err) {
      setDeleteError(
        err instanceof ApiError
          ? err.message
          : `We couldn’t move ${customer.firstName} ${customer.lastName}’s follow-up.`,
      );
    } finally {
      setSnoozingId(null);
    }
  }

  function saved(customer: Customer, verb: string) {
    // Qualifying a lead from its form keeps it open, now as an opportunity, and switches the
    // list to the Opportunities view.
    const qualified =
      editing?.mode === 'edit' &&
      editing.customer.status === 'lead' &&
      customer.status === 'opportunity';
    setCustomers((current) => {
      const customers = current ?? [];
      return customers.some((c) => c.id === customer.id)
        ? customers.map((c) => (c.id === customer.id ? customer : c))
        : [customer, ...customers];
    });
    if (editing?.mode === 'create' || qualified) {
      setQuery('');
      setStatus(qualified ? 'opportunity' : '');
      setService('');
      setDueOnly(false);
    }
    setQualifiedId(qualified ? customer.id : null);
    setFindQualified(qualified);
    setEditing(qualified ? { mode: 'edit', customer } : null);
    setDeleteError('');
    setNoticeLink(null);
    setNotice(
      `${customer.firstName} ${customer.lastName} ${qualified ? 'is now an opportunity' : verb}.`,
    );
  }

  // An accepted quote's job was scheduled from the opportunity: it's an account now.
  function scheduledFromQuote({ customer, account, job, jobError }: ScheduledFromQuote) {
    const name = `${customer.firstName} ${customer.lastName}`;
    saved(customer, 'is now an account');
    setNoticeLink({ to: `/accounts/${account.id}`, label: 'Open the account' });
    if (job) {
      setNotice(
        `${name} is now an account. The visit is booked for ${formatDateTime(job.scheduledAt)}.`,
      );
    } else {
      setNotice(`${name} is now an account.`);
      setDeleteError(`The visit wasn’t booked: ${jobError} Book it from ${name}’s account page.`);
    }
  }

  // Converts an opportunity into an account, or reopens a lost customer as a lead.
  async function advance(customer: Customer) {
    if (advancing.current) return;
    const name = `${customer.firstName} ${customer.lastName}`;
    if (
      customer.status === 'opportunity' &&
      !(await confirm(
        `Convert ${name} to an account? This creates an account and contact for them, ` +
          `subscribed to ${SERVICE_LABELS[customer.service]}.`,
        { confirmLabel: 'Convert to account' },
      ))
    ) {
      return;
    }
    advancing.current = true;
    setAdvancingId(customer.id);
    setDeleteError('');
    setNotice('');
    setNoticeLink(null);
    try {
      if (customer.status === 'lost') {
        saved((await setCustomerStatus(customer.id, 'lead')).customer, 'is a lead again');
      } else {
        const res = await convertCustomer(customer.id);
        saved(res.customer, 'is now an account');
        setNoticeLink({ to: `/accounts/${res.account.id}`, label: 'Open the account' });
      }
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : `We couldn’t update ${name}.`);
    } finally {
      advancing.current = false;
      setAdvancingId(null);
    }
  }

  async function remove(customer: Customer) {
    if (deleting.current) return;
    const name = `${customer.firstName} ${customer.lastName}`;
    if (!(await confirm(`Delete ${name}? This can’t be undone.`, DELETE))) return;
    deleting.current = true;
    setDeletingId(customer.id);
    setDeleteError('');
    setNotice('');
    try {
      await deleteCustomer(customer.id);
      setCustomers((current) => current?.filter((c) => c.id !== customer.id) ?? null);
      setEditing(null);
      setNoticeLink(null);
      setNotice(`${name} deleted.`);
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : `We couldn’t delete ${name}.`);
    } finally {
      deleting.current = false;
      setDeletingId(null);
    }
  }

  return (
    <div className="app-shell">
      <title>Leads | Lyra</title>
      <AppHeader />

      <main className="app-main">
        <div className="page-title">
          <div>
            <h1>Leads</h1>
            <p>Qualify leads into opportunities, then convert them into accounts.</p>
          </div>
          {canEdit && (
            <div className="page-actions">
              <Link className="btn" to="/import?kind=leads">
                Import CSV
              </Link>
              <ExportLink name="leads" />
              <button
                className="btn btn-primary"
                disabled={customers === null || editing !== null || deletingId !== null}
                onClick={() => {
                  setNotice('');
                  setDeleteError('');
                  setEditing({ mode: 'create' });
                }}
              >
                Add lead
              </button>
            </div>
          )}
        </div>

        {notice && (
          <p className="notice" role="status">
            {notice}
            {noticeLink && (
              <>
                {' '}
                <Link to={noticeLink.to}>{noticeLink.label}</Link>
              </>
            )}
          </p>
        )}
        {deleteError && (
          <p className="auth-error" role="alert">
            {deleteError}
          </p>
        )}

        {editing && (
          <CustomerForm
            key={editing.mode === 'edit' ? editing.customer.id : 'new'}
            customer={editing.mode === 'edit' ? editing.customer : null}
            onCancel={() => setEditing(null)}
            onSaved={saved}
            onDelete={remove}
            onConvert={advance}
            converting={advancingId !== null}
            deleting={deletingId !== null}
          />
        )}
        {editing?.mode === 'edit' && editing.customer.status === 'opportunity' && canEdit && (
          <LeadQuotes
            key={`quotes-${editing.customer.id}`}
            lead={editing.customer}
            onScheduled={scheduledFromQuote}
          />
        )}
        {editing?.mode === 'edit' && (
          <LeadHistory
            key={`history-${editing.customer.id}-${editing.customer.updatedAt}`}
            customerId={editing.customer.id}
          />
        )}

        {customers !== null && (due.length > 0 || dueOnly) && (
          <div className={`followups${dueOnly ? ' is-on' : ''}`}>
            <p>
              <strong>
                {due.length === 0
                  ? 'All caught up'
                  : `${due.length} ${due.length === 1 ? 'follow-up' : 'follow-ups'} due`}
              </strong>
              {due.length > 0 &&
                (overdue > 0
                  ? `: ${overdue} overdue, ${due.length - overdue} today`
                  : ': all for today')}
            </p>
            <button
              type="button"
              className="btn btn-link"
              aria-pressed={dueOnly}
              onClick={() => setDueOnly((on) => !on)}
            >
              {dueOnly ? 'Show all leads' : 'Show follow-ups due'}
            </button>
          </div>
        )}

        {customers !== null && (
          <div className="pipeline" role="group" aria-label="Pipeline stages">
            <svg
              className="pipeline-line"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <polyline
                points={[LEAD_STAR, OPP_STAR, VEGA].map((s) => `${s!.x},${s!.y}`).join(' ')}
              />
              <polyline
                className="pipeline-line-lost"
                points={`${VEGA!.x},${VEGA!.y} ${LOST_STAR!.x},${LOST_STAR!.y}`}
              />
            </svg>
            {STAGES.map((stage) => {
              const count = stageCounts[stage.status];
              const size = starSize(count, Math.max(...Object.values(stageCounts)));
              return (
                <button
                  key={stage.status}
                  type="button"
                  className={`pipeline-stage pipeline-${stage.status}`}
                  style={{
                    left: `calc(28px + (100% - 56px) * ${stage.x / 100})`,
                    top: `${stage.y}%`,
                  }}
                  aria-pressed={status === stage.status}
                  title={stage.hint}
                  onClick={() => setStatus(status === stage.status ? '' : stage.status)}
                >
                  <span className="pipeline-star" aria-hidden="true">
                    <i style={{ width: size, height: size }} />
                  </span>
                  <strong>{count}</strong>
                  <span>
                    {stage.label}
                    {stage.star && <small aria-hidden="true"> · {stage.star}</small>}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div className="filters">
          <input
            type="search"
            placeholder="Search by name, email, phone, or address"
            aria-label="Search customers"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label="Filter by stage"
            value={status}
            onChange={(e) => setStatus(e.target.value as CustomerStatus | '')}
          >
            <option value="">All stages</option>
            {Object.entries(STATUS_LABELS).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by service"
            value={service}
            onChange={(e) => setService(e.target.value as ServiceType | '')}
          >
            <option value="">All trades</option>
            {Object.entries(SERVICE_LABELS).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {customers !== null && !loadError && (
          <p className="customer-count">
            {query || status || service || dueOnly
              ? `${visible.length} of ${customers.length} leads`
              : `${customers.length} total`}
          </p>
        )}

        {loadError ? (
          <div className="auth-error" role="alert">
            {loadError}{' '}
            <button className="btn btn-link" onClick={() => setReloadKey((k) => k + 1)}>
              Retry
            </button>
          </div>
        ) : customers === null ? (
          <p className="muted" role="status">
            Loading customers…
          </p>
        ) : visible.length === 0 ? (
          <div className="customer-empty">
            <h2>{customers.length === 0 ? 'No leads yet' : 'No matching leads'}</h2>
            <p>
              {customers.length === 0
                ? canEdit
                  ? 'Add your first lead to start tracking it through the pipeline.'
                  : 'Leads added by your office team will appear here.'
                : 'Try a different search or clear the filters.'}
            </p>
            {customers.length > 0 && (
              <button
                className="btn"
                onClick={() => {
                  setQuery('');
                  setStatus('');
                  setService('');
                  setDueOnly(false);
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div
              className="customer-table-scroll"
              role="region"
              aria-label="Lead list"
              tabIndex={0}
            >
              <table className="customer-table lead-table">
                <caption className="visually-hidden">
                  Leads, opportunities and converted customers
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Trade</th>
                    <th scope="col">Stage</th>
                    <th scope="col" className="hide-sm">
                      Phone
                    </th>
                    <th scope="col">Next follow-up</th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((c) => (
                    <tr
                      key={c.id}
                      className={c.id === qualifiedId ? 'is-just-qualified' : undefined}
                    >
                      <td>
                        <b>
                          {c.firstName} {c.lastName}
                        </b>
                        <small>{c.email ?? c.phone}</small>
                      </td>
                      <td>{SERVICE_LABELS[c.service]}</td>
                      <td>
                        <span className={`tag tag-${c.status}`}>{STATUS_LABELS[c.status]}</span>
                      </td>
                      <td className="hide-sm nowrap">
                        {c.phone ? (
                          <a
                            href={telHref(c.phone)}
                            aria-label={`Call ${c.firstName} ${c.lastName} at ${c.phone}`}
                          >
                            {c.phone}
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        {!c.followUpDate ? (
                          '—'
                        ) : isDue(c, today) ? (
                          <span className="due-cell">
                            <span
                              className={
                                c.followUpDate < today ? 'due due-overdue' : 'due due-today'
                              }
                            >
                              {c.followUpDate < today
                                ? `Overdue · ${shortDate(c.followUpDate)}`
                                : 'Today'}
                            </span>
                            {canEdit && (
                              <button
                                className="btn btn-link due-snooze"
                                disabled={snoozingId !== null || editing !== null}
                                onClick={() => void snooze(c)}
                                aria-label={`Follow up with ${c.firstName} ${c.lastName} in a week instead`}
                              >
                                {snoozingId === c.id ? 'Saving…' : '+1 week'}
                              </button>
                            )}
                          </span>
                        ) : (
                          formatDate(c.followUpDate)
                        )}
                      </td>
                      <td>
                        <div className="customer-actions">
                          {c.status === 'converted' ? (
                            c.accountId !== null ? (
                              <Link className="btn btn-link" to={`/accounts/${c.accountId}`}>
                                View account
                              </Link>
                            ) : (
                              <span className="muted">Account deleted</span>
                            )
                          ) : (
                            canEdit &&
                            c.status !== 'lead' && (
                              <button
                                className="btn btn-link"
                                disabled={
                                  editing !== null || deletingId !== null || advancingId !== null
                                }
                                onClick={() => advance(c)}
                                aria-label={`${ADVANCE_VERBS[c.status]} ${c.firstName} ${c.lastName}`}
                              >
                                {advancingId === c.id ? 'Saving…' : ADVANCE_LABELS[c.status]}
                              </button>
                            )
                          )}
                          {canEdit && (
                            <>
                              <button
                                className="btn btn-link"
                                disabled={editing !== null || deletingId !== null}
                                onClick={() => setEditing({ mode: 'edit', customer: c })}
                                aria-label={`Open ${c.firstName} ${c.lastName}`}
                              >
                                Open
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} noun="leads" />
          </>
        )}
      </main>
    </div>
  );
}

/** A lead's change history under their form, loaded only once it's opened. */
function LeadHistory({ customerId }: { customerId: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="customer-form lead-history" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <h2>History</h2>
      </summary>
      {open && <HistoryList query={{ customerId }} showSubject={false} />}
    </details>
  );
}

function CustomerForm({
  customer,
  onCancel,
  onSaved,
  onDelete,
  onConvert,
  converting,
  deleting,
}: {
  customer: Customer | null;
  onCancel: () => void;
  onSaved: (customer: Customer, verb: string) => void;
  onDelete: (customer: Customer) => void;
  /** Turns a saved opportunity into an account. */
  onConvert: (customer: Customer) => void;
  converting: boolean;
  deleting: boolean;
}) {
  const [values, setValues] = useState<CustomerInput>(customer ? toInput(customer) : EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);

  const set =
    <K extends keyof CustomerInput>(key: K) =>
    (e: { target: { value: string } }) =>
      setValues((v) => ({ ...v, [key]: e.target.value as CustomerInput[K] }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting.current || deleting) return;
    const local: FieldErrors = {};
    if (!values.firstName.trim()) local.firstName = ['First name is required'];
    if (!values.lastName.trim()) local.lastName = ['Last name is required'];
    if (!values.email.trim() && !values.phone.trim())
      local.phone = ['Add an email or phone number so you can reach this customer.'];
    setErrors(local);
    setFormError('');
    if (Object.keys(local).length > 0) return;

    submitting.current = true;
    setPending(true);
    try {
      const res = customer
        ? await updateCustomer(customer.id, values)
        : await createCustomer(values);
      onSaved(res.customer, customer ? 'updated' : 'added');
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.details);
        setFormError(err.message);
      } else {
        setFormError('We couldn’t save this customer. Check your connection and try again.');
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  const field = (key: keyof CustomerInput, label: string, input: ReactNode) => (
    <div className={`form-field${key === 'address' || key === 'notes' ? ' span2' : ''}`}>
      <label htmlFor={`f-${key}`}>{label}</label>
      {input}
      {errors[key] && (
        <p className="field-error" id={`f-${key}-error`}>
          {errors[key][0]}
        </p>
      )}
    </div>
  );
  const invalid = (key: keyof CustomerInput) => ({
    'aria-invalid': Boolean(errors[key]),
    'aria-describedby': errors[key] ? `f-${key}-error` : undefined,
  });
  const text = (key: keyof CustomerInput, type = 'text') => (
    <input
      id={`f-${key}`}
      type={type}
      value={values[key]}
      onChange={set(key)}
      autoFocus={key === 'firstName'}
      {...invalid(key)}
    />
  );
  const select = (key: keyof CustomerInput, labels: Record<string, string>) => (
    <select id={`f-${key}`} value={values[key]} onChange={set(key)} {...invalid(key)}>
      {Object.entries(labels).map(([v, label]) => (
        <option key={v} value={v}>
          {label}
        </option>
      ))}
    </select>
  );

  return (
    <form className="customer-form" onSubmit={submit} noValidate aria-labelledby="form-title">
      <h2 id="form-title">
        {!customer
          ? 'New lead'
          : customer.status === 'opportunity'
            ? `Opportunity: ${customer.firstName} ${customer.lastName}`
            : `Edit ${customer.firstName} ${customer.lastName}`}
      </h2>
      <fieldset disabled={pending || deleting}>
        <div className="form-grid">
          {field('firstName', 'First name', text('firstName'))}
          {field('lastName', 'Last name', text('lastName'))}
          {field('email', 'Email', text('email', 'email'))}
          {field('phone', 'Phone', text('phone', 'tel'))}
          {field('address', 'Address', text('address'))}
          {field('service', 'Trade', select('service', SERVICE_LABELS))}
          {customer?.status === 'converted'
            ? field(
                'status',
                'Stage',
                <p className="muted" id="f-status">
                  Converted to an account
                </p>,
              )
            : field('status', 'Stage', select('status', EDITABLE_STATUS_LABELS))}
          {field(
            'preferredContact',
            'Preferred contact',
            select('preferredContact', CONTACT_LABELS satisfies Record<ContactMethod, string>),
          )}
          {field('followUpDate', 'Next follow-up', text('followUpDate', 'date'))}
          {field(
            'notes',
            'Notes',
            <textarea
              id="f-notes"
              rows={3}
              value={values.notes}
              onChange={set('notes')}
              {...invalid('notes')}
            />,
          )}
        </div>
        {formError && (
          <p className="auth-error" role="alert">
            {formError}
          </p>
        )}
        <div className="form-actions">
          {customer && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => onDelete(customer)}
              aria-label={`Delete ${customer.firstName} ${customer.lastName}`}
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          {customer?.status === 'opportunity' && (
            <button
              type="button"
              className="btn btn-advance"
              disabled={converting}
              onClick={() => onConvert(customer)}
            >
              {converting ? 'Converting…' : 'Convert to account'}
            </button>
          )}
          <button type="submit" className="btn btn-primary">
            {pending ? 'Saving…' : customer ? 'Save changes' : 'Add lead'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
