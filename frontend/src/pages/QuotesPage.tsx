import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { listAccounts } from '../api/accounts';
import { ApiError, type FieldErrors } from '../api/client';
import { listCustomers } from '../api/customers';
import { listTechnicians } from '../api/jobs';
import {
  acceptQuote,
  createQuote,
  declineQuote,
  deleteQuote,
  listQuotes,
  emailQuote,
  sendQuote,
  updateQuote,
} from '../api/quotes';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { QuoteLinesTable, QuoteTag } from '../components/quotes/QuoteParts';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import { formatDateTime } from '../types/crm';
import { SERVICE_LABELS, type ServiceType } from '../types/customer';
import { formatCents, fromLocalInput } from '../types/jobs';
import {
  QUOTE_STATUS_LABELS,
  type Quote,
  type QuoteInput,
  type QuoteStatus,
  validity,
} from '../types/quotes';
import './DashboardPage.css';
import './CrmPages.css';
import '../components/quotes/quotes.css';

type Filter = 'open' | QuoteStatus | 'all';
const FILTERS: Record<Filter, string> = {
  open: 'Drafts and sent',
  draft: 'Drafts',
  sent: 'Sent, waiting',
  accepted: 'Accepted',
  declined: 'Declined',
  all: 'All quotes',
};

interface Recipient {
  /** "account:3" or "lead:12" */
  key: string;
  name: string;
  service?: ServiceType;
}

type LineDraft = QuoteInput['lines'][number];
const blankLine = (): LineDraft => ({ description: '', quantity: '1', unitPrice: '' });

/** Cents for a typed price × quantity, or null while it isn't a number yet. */
function draftCents(line: LineDraft): number | null {
  const q = Number(line.quantity);
  const p = Number(line.unitPrice.replace(/[$,\s]/g, ''));
  if (!line.quantity || !line.unitPrice || !Number.isFinite(q) || !Number.isFinite(p)) return null;
  return Math.round(q * Math.round(p * 100));
}

const recipientKey = (q: Pick<Quote, 'accountId' | 'customerId'>) =>
  q.accountId !== null ? `account:${q.accountId}` : `lead:${q.customerId}`;

export function QuotesPage() {
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>(() => (params.has('quote') ? 'all' : 'open'));
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ quote: Quote | null; recipient?: string } | null>(() => {
    // ?for=account:3 opens a new quote for that account (from the account's page).
    const preset = params.get('for');
    return preset ? { quote: null, recipient: preset } : null;
  });
  // ?quote=12 opens that quote (from the account's page).
  const [selectedId, setSelectedId] = useState<number | null>(() =>
    params.get('quote') ? Number(params.get('quote')) : null,
  );
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);

  const { data, setData, errorMessage, reload } = useLoad(
    async (signal) => {
      const [quotes, accounts, leads, technicians] = await Promise.all([
        listQuotes({}, signal).then((r) => r.quotes),
        listAccounts(signal).then((r) => r.accounts),
        listCustomers(signal).then((r) => r.customers),
        listTechnicians(signal).then((r) => r.technicians),
      ]);
      const recipients: Recipient[] = [
        ...accounts
          .map((a) => ({ key: `account:${a.id}`, name: a.name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        ...leads
          .filter((c) => c.status === 'lead' || c.status === 'opportunity')
          .map((c) => ({
            key: `lead:${c.id}`,
            name: `${c.firstName} ${c.lastName}`,
            service: c.service,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      ];
      return { quotes, recipients, technicians };
    },
    true,
    'We couldn’t load quotes.',
  );

  const quotes = useMemo(() => data?.quotes ?? [], [data]);
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return quotes.filter(
      (q) =>
        (filter === 'all' ||
          (filter === 'open'
            ? q.status === 'draft' || q.status === 'sent'
            : q.status === filter)) &&
        (!term || `${q.number} ${q.title} ${q.recipientName}`.toLowerCase().includes(term)),
    );
  }, [quotes, filter, search]);
  const pagination = usePagination(shown, `${filter}|${search}`);

  const sent = quotes.filter((q) => q.status === 'sent');
  const drafts = quotes.filter((q) => q.status === 'draft');
  const sum = (list: Quote[]) => list.reduce((s, q) => s + q.totalCents, 0);
  const selected = quotes.find((q) => q.id === selectedId) ?? null;

  function replace(quote: Quote) {
    setData((current) =>
      current
        ? {
            ...current,
            quotes: current.quotes.some((q) => q.id === quote.id)
              ? current.quotes.map((q) => (q.id === quote.id ? quote : q))
              : [quote, ...current.quotes],
          }
        : current,
    );
  }

  async function act(fn: () => Promise<string>) {
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      setNotice(await fn());
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'That didn’t go through. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function closeEditor() {
    setEditing(null);
    if (params.has('for')) setParams({}, { replace: true });
  }

  return (
    <div className="app-shell">
      <title>Quotes | Lyra</title>
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>Quotes</h1>
            <p>Price the work, send it, and record the customer’s answer.</p>
          </div>
          {!editing && (
            <button className="btn btn-primary" onClick={() => setEditing({ quote: null })}>
              New quote
            </button>
          )}
        </div>

        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {actionError && (
          <p className="auth-error" role="alert">
            {actionError}
          </p>
        )}

        {editing && data && (
          <QuoteEditor
            key={editing.quote?.id ?? 'new'}
            quote={editing.quote}
            recipients={data.recipients}
            initialRecipient={editing.recipient}
            onCancel={closeEditor}
            onSaved={(quote, created) => {
              replace(quote);
              setSelectedId(quote.id);
              closeEditor();
              setNotice(created ? `Saved ${quote.number} as a draft.` : `Saved ${quote.number}.`);
            }}
          />
        )}

        <div className="quote-totals">
          <div className="quote-total quote-total-sent">
            <strong>{formatCents(sum(sent))}</strong>
            <span>Out for an answer</span>
            <small>
              {sent.length} sent {sent.length === 1 ? 'quote' : 'quotes'}
            </small>
          </div>
          <div className="quote-total quote-total-draft">
            <strong>{formatCents(sum(drafts))}</strong>
            <span>In drafts</span>
            <small>{drafts.length} not sent yet</small>
          </div>
        </div>

        {selected && (
          <QuoteDetail
            quote={selected}
            busy={busy}
            technicians={data?.technicians ?? []}
            onClose={() => setSelectedId(null)}
            onEdit={() => setEditing({ quote: selected })}
            onEmail={() =>
              act(async () => {
                const { quote, sentTo } = await emailQuote(selected.id);
                replace(quote);
                return `${quote.number} emailed to ${sentTo.join(', ')}.`;
              })
            }
            onSend={() =>
              act(async () => {
                const { quote } = await sendQuote(selected.id);
                replace(quote);
                return `${quote.number} is marked as sent to ${quote.recipientName}.`;
              })
            }
            onAccept={(schedule) =>
              act(async () => {
                const { quote, job } = await acceptQuote(selected.id, schedule);
                replace(quote);
                return job
                  ? `${quote.number} accepted. The visit is booked for ${formatDateTime(job.scheduledAt)}.`
                  : `${quote.number} accepted.`;
              })
            }
            onDecline={() =>
              act(async () => {
                if (
                  !(await confirm(`Mark ${selected.number} as declined?`, {
                    confirmLabel: 'Mark declined',
                  }))
                )
                  return '';
                const { quote } = await declineQuote(selected.id);
                replace(quote);
                return `${quote.number} is marked as declined.`;
              })
            }
            onDelete={() =>
              act(async () => {
                if (
                  !(await confirm(`Delete ${selected.number}? This can’t be undone.`, {
                    confirmLabel: 'Delete quote',
                    danger: true,
                  }))
                )
                  return '';
                await deleteQuote(selected.id);
                setSelectedId(null);
                reload();
                return `Deleted ${selected.number}.`;
              })
            }
          />
        )}

        <div className="filters">
          <label className="visually-hidden" htmlFor="quote-search">
            Search quotes
          </label>
          <input
            id="quote-search"
            type="search"
            placeholder="Search by number, title, or customer"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <label className="visually-hidden" htmlFor="quote-filter">
            Show
          </label>
          <select
            id="quote-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
          >
            {(Object.keys(FILTERS) as Filter[]).map((f) => (
              <option key={f} value={f}>
                {FILTERS[f]}
              </option>
            ))}
          </select>
        </div>

        {errorMessage ? (
          <div className="auth-error" role="alert">
            {errorMessage}{' '}
            <button className="btn btn-link" onClick={reload}>
              Try again
            </button>
          </div>
        ) : !data ? (
          <p className="muted">Loading quotes…</p>
        ) : shown.length === 0 ? (
          <p className="muted">
            {quotes.length === 0
              ? 'No quotes yet. Write one with “New quote”.'
              : 'No quotes match.'}
          </p>
        ) : (
          <>
            <div
              className="customer-table-scroll"
              role="region"
              aria-label="Quote list"
              tabIndex={0}
            >
              <table className="customer-table quotes-table">
                <thead>
                  <tr>
                    <th scope="col">Quote</th>
                    <th scope="col">For</th>
                    <th scope="col" className="num">
                      Total
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col" className="hide-sm">
                      Updated
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((q) => (
                    <tr key={q.id} aria-selected={q.id === selectedId}>
                      <td>
                        <button
                          className="link-button"
                          onClick={() => {
                            setSelectedId(q.id);
                            setNotice('');
                            setActionError('');
                          }}
                        >
                          <b>{q.title}</b>
                        </button>
                        <small className="row-sub">
                          {q.number} · {SERVICE_LABELS[q.serviceType]}
                        </small>
                      </td>
                      <td>
                        {q.accountId !== null ? (
                          <Link to={`/accounts/${q.accountId}`}>{q.recipientName}</Link>
                        ) : (
                          q.recipientName
                        )}
                        <small className="row-sub">
                          {q.accountId !== null ? 'Account' : 'Lead'}
                        </small>
                      </td>
                      <td className="num">{formatCents(q.totalCents)}</td>
                      <td>
                        <QuoteTag status={q.status} />
                      </td>
                      <td className="hide-sm">{formatDateTime(q.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} noun="quotes" />
          </>
        )}
      </main>
    </div>
  );
}

function QuoteDetail({
  quote,
  busy,
  technicians,
  onClose,
  onEdit,
  onSend,
  onEmail,
  onAccept,
  onDecline,
  onDelete,
}: {
  quote: Quote;
  busy: boolean;
  technicians: { id: number; name: string }[];
  onClose: () => void;
  onEdit: () => void;
  onSend: () => void;
  onEmail: () => void;
  onAccept: (schedule?: { scheduledAt: string; assignedTo: number | null }) => void;
  onDelete: () => void;
  onDecline: () => void;
}) {
  const [accepting, setAccepting] = useState(false);
  const [when, setWhen] = useState('');
  const [tech, setTech] = useState('');
  const open = quote.status === 'draft' || quote.status === 'sent';
  const expiry = validity(quote);
  const titleId = `quote-${quote.id}-title`;

  return (
    <section className="customer-form quote-detail" aria-labelledby={titleId}>
      <div className="quote-detail-head">
        <div>
          <h2 id={titleId}>
            {quote.number} · {quote.title}
          </h2>
          <p className="muted">
            For {quote.recipientName} ({quote.accountId !== null ? 'account' : 'lead'}) ·{' '}
            {SERVICE_LABELS[quote.serviceType]}
            {expiry && ` · ${expiry}`}
            {quote.sentAt && ` · Sent ${formatDateTime(quote.sentAt)}`}
            {quote.decidedAt &&
              ` · ${QUOTE_STATUS_LABELS[quote.status]} ${formatDateTime(quote.decidedAt)}`}
          </p>
        </div>
        <QuoteTag status={quote.status} />
      </div>
      <QuoteLinesTable quote={quote} />
      {quote.notes && <p className="quote-notes">{quote.notes}</p>}
      {quote.jobId !== null && (
        <p className="quote-job">
          Visit booked: <Link to="/jobs">see it on Jobs</Link>
        </p>
      )}

      {accepting ? (
        <form
          className="quote-accept"
          onSubmit={(e) => {
            e.preventDefault();
            onAccept(
              when
                ? { scheduledAt: fromLocalInput(when), assignedTo: tech ? Number(tech) : null }
                : undefined,
            );
            setAccepting(false);
          }}
        >
          <p>
            <b>Book the visit now?</b>{' '}
            <span className="muted">Leave the time empty to book it later.</span>
          </p>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="accept-when">Visit time</label>
              <input
                id="accept-when"
                type="datetime-local"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label htmlFor="accept-tech">Technician</label>
              <select id="accept-tech" value={tech} onChange={(e) => setTech(e.target.value)}>
                <option value="">Unassigned</option>
                {technicians.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {when ? 'Accept and book' : 'Accept'}
            </button>
            <button className="btn" type="button" onClick={() => setAccepting(false)}>
              Back
            </button>
          </div>
        </form>
      ) : (
        <div className="form-actions">
          {open && (
            <button className="btn btn-primary" disabled={busy} onClick={onEmail}>
              {quote.status === 'draft' ? 'Email to customer' : 'Email again'}
            </button>
          )}
          {quote.status === 'draft' && (
            <button className="btn" disabled={busy} onClick={onSend}>
              Mark as sent
            </button>
          )}
          {open && (
            <>
              <button
                className="btn"
                disabled={busy}
                onClick={() => (quote.accountId !== null ? setAccepting(true) : onAccept())}
              >
                Customer accepted
              </button>
              <button className="btn" disabled={busy} onClick={onDecline}>
                Customer declined
              </button>
              <button className="btn" disabled={busy} onClick={onEdit}>
                Edit
              </button>
            </>
          )}
          <span className="spacer" />
          {quote.status !== 'accepted' && (
            <button className="btn btn-danger" disabled={busy} onClick={onDelete}>
              Delete
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      )}
      {quote.status === 'accepted' && quote.accountId === null && (
        <p className="muted">
          Accepted by a lead. Convert them to an account on the Leads page to book the visit; the
          quote moves with them.
        </p>
      )}
    </section>
  );
}

function QuoteEditor({
  quote,
  recipients,
  initialRecipient,
  onCancel,
  onSaved,
}: {
  quote: Quote | null;
  recipients: Recipient[];
  initialRecipient?: string;
  onCancel: () => void;
  onSaved: (quote: Quote, created: boolean) => void;
}) {
  const [recipient, setRecipient] = useState(
    quote ? recipientKey(quote) : (initialRecipient ?? ''),
  );
  const [serviceType, setServiceType] = useState<ServiceType | ''>(quote?.serviceType ?? '');
  const [title, setTitle] = useState(quote?.title ?? '');
  const [validUntil, setValidUntil] = useState(quote?.validUntil ?? '');
  const [notes, setNotes] = useState(quote?.notes ?? '');
  const [lines, setLines] = useState<LineDraft[]>(
    quote
      ? quote.lines.map((l) => ({
          description: l.description,
          quantity: String(l.quantity),
          unitPrice: (l.unitPriceCents / 100).toFixed(2),
        }))
      : [blankLine()],
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const total = lines.reduce((s, l) => s + (draftCents(l) ?? 0), 0);
  const accounts = recipients.filter((r) => r.key.startsWith('account:'));
  const leads = recipients.filter((r) => r.key.startsWith('lead:'));

  function setLine(i: number, patch: Partial<LineDraft>) {
    setLines((current) => current.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErrors({});
    setFormError('');
    if (!recipient) return setErrors({ recipient: ['Choose who the quote is for'] });
    if (!serviceType) return setErrors({ serviceType: ['Choose a trade'] });
    const filled = lines.filter((l) => l.description.trim() || l.unitPrice.trim());
    const body = { serviceType, title, notes, validUntil, lines: filled };
    setSaving(true);
    try {
      if (quote) {
        onSaved((await updateQuote(quote.id, body)).quote, false);
      } else {
        const [kind, id] = recipient.split(':');
        const to = kind === 'account' ? { accountId: Number(id) } : { customerId: Number(id) };
        onSaved((await createQuote({ ...to, ...body })).quote, true);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.details);
        setFormError(
          Object.keys(err.details).length ? 'Check the highlighted fields.' : err.message,
        );
      } else setFormError('We couldn’t save the quote. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const fieldError = (name: string) =>
    errors[name]?.[0] ? (
      <small className="field-error" id={`${name}-error`}>
        {errors[name][0]}
      </small>
    ) : null;
  const invalid = (name: string) =>
    errors[name] ? { 'aria-invalid': true, 'aria-describedby': `${name}-error` } : {};

  return (
    <form className="customer-form quote-editor" onSubmit={submit} noValidate>
      <h2>{quote ? `Edit ${quote.number}` : 'New quote'}</h2>
      {formError && (
        <p className="auth-error" role="alert">
          {formError}
        </p>
      )}
      <fieldset disabled={saving}>
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="quote-recipient">For</label>
            <select
              id="quote-recipient"
              value={recipient}
              disabled={quote !== null}
              onChange={(e) => {
                setRecipient(e.target.value);
                const lead = leads.find((r) => r.key === e.target.value);
                if (lead?.service && !serviceType) setServiceType(lead.service);
              }}
              {...invalid('recipient')}
            >
              <option value="">Choose an account or lead</option>
              <optgroup label="Accounts">
                {accounts.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Leads">
                {leads.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.name}
                  </option>
                ))}
              </optgroup>
            </select>
            {fieldError('recipient')}
            {fieldError('accountId')}
            {fieldError('customerId')}
          </div>
          <div className="form-field">
            <label htmlFor="quote-service">Trade</label>
            <select
              id="quote-service"
              value={serviceType}
              onChange={(e) => setServiceType(e.target.value as ServiceType)}
              {...invalid('serviceType')}
            >
              <option value="">Choose a trade</option>
              {(Object.keys(SERVICE_LABELS) as ServiceType[]).map((s) => (
                <option key={s} value={s}>
                  {SERVICE_LABELS[s]}
                </option>
              ))}
            </select>
            {fieldError('serviceType')}
          </div>
          <div className="form-field">
            <label htmlFor="quote-title">Title</label>
            <input
              id="quote-title"
              value={title}
              maxLength={200}
              placeholder="e.g. Repaint living room and hall"
              onChange={(e) => setTitle(e.target.value)}
              {...invalid('title')}
            />
            {fieldError('title')}
          </div>
          <div className="form-field">
            <label htmlFor="quote-valid">Valid until (optional)</label>
            <input
              id="quote-valid"
              type="date"
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
              {...invalid('validUntil')}
            />
            {fieldError('validUntil')}
          </div>
        </div>

        <table className="quote-lines quote-lines-edit">
          <caption className="visually-hidden">Line items</caption>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="num">
                Qty
              </th>
              <th scope="col" className="num">
                Unit price ($)
              </th>
              <th scope="col" className="num">
                Amount
              </th>
              <th scope="col">
                <span className="visually-hidden">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const cents = draftCents(l);
              return (
                <tr key={i}>
                  <td>
                    <input
                      aria-label={`Line ${i + 1} description`}
                      value={l.description}
                      maxLength={300}
                      onChange={(e) => setLine(i, { description: e.target.value })}
                    />
                  </td>
                  <td className="num">
                    <input
                      aria-label={`Line ${i + 1} quantity`}
                      inputMode="decimal"
                      value={l.quantity}
                      onChange={(e) => setLine(i, { quantity: e.target.value })}
                    />
                  </td>
                  <td className="num">
                    <input
                      aria-label={`Line ${i + 1} unit price`}
                      inputMode="decimal"
                      value={l.unitPrice}
                      placeholder="0.00"
                      onChange={(e) => setLine(i, { unitPrice: e.target.value })}
                    />
                  </td>
                  <td className="num">{cents === null ? '—' : formatCents(cents)}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-link"
                      disabled={lines.length === 1}
                      onClick={() => setLines((current) => current.filter((_, j) => j !== i))}
                      aria-label={`Remove line ${i + 1}`}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td>
                <button
                  type="button"
                  className="btn"
                  disabled={lines.length >= 50}
                  onClick={() => setLines((current) => [...current, blankLine()])}
                >
                  Add line
                </button>
              </td>
              <th scope="row" colSpan={2}>
                Total
              </th>
              <td className="num" aria-live="polite">
                {formatCents(total)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
        {errors.lines && (
          <p className="field-error" role="alert">
            {errors.lines[0]}
          </p>
        )}

        <div className="form-field span2 quote-notes-field">
          <label htmlFor="quote-notes">Notes for the customer (optional)</label>
          <textarea
            id="quote-notes"
            rows={3}
            value={notes}
            maxLength={5000}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>

        <div className="form-actions">
          <button className="btn btn-primary" type="submit">
            {saving ? 'Saving…' : quote ? 'Save changes' : 'Save draft'}
          </button>
          <button className="btn" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
