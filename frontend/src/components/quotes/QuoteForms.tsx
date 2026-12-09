import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError, type FieldErrors } from '../../api/client';
import { createQuote, updateQuote } from '../../api/quotes';
import { formatDateTime } from '../../types/crm';
import { SERVICE_LABELS, type ServiceType } from '../../types/customer';
import { formatCents, fromLocalInput } from '../../types/jobs';
import { QUOTE_STATUS_LABELS, type Quote, type QuoteInput, validity } from '../../types/quotes';
import { QuoteLinesTable, QuoteTag } from './QuoteParts';
import './quotes.css';

// The quote editor and detail view, shared by the Quotes page and an open opportunity on Leads.

export interface Recipient {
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

/** One quote: its lines, and what the office can do with it next. */
export function QuoteDetail({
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
  onSchedule,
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
  /** For a quote a lead accepted: converts them to an account and books the visit. */
  onSchedule?: () => void;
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

      {quote.status === 'accepted' && quote.accountId === null && onSchedule && (
        <div className="quote-schedule">
          <p>
            <b>Accepted.</b> Schedule the job to book the visit: {quote.recipientName} becomes an
            account, and the quote moves with them.
          </p>
          <button className="btn btn-primary" disabled={busy} onClick={onSchedule}>
            Schedule the job
          </button>
        </div>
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
      {quote.status === 'accepted' && quote.accountId === null && !onSchedule && (
        <p className="muted">
          Accepted by a lead. Convert them to an account on the Leads page to book the visit; the
          quote moves with them.
        </p>
      )}
    </section>
  );
}

/** Writes a new quote or edits a draft or sent one. */
export function QuoteEditor({
  quote,
  recipients,
  initialRecipient,
  lockRecipient = false,
  onCancel,
  onSaved,
}: {
  quote: Quote | null;
  recipients: Recipient[];
  initialRecipient?: string;
  /** The quote can only be for `initialRecipient` (e.g. written from the lead's own page). */
  lockRecipient?: boolean;
  onCancel: () => void;
  onSaved: (quote: Quote, created: boolean) => void;
}) {
  const [recipient, setRecipient] = useState(
    quote ? recipientKey(quote) : (initialRecipient ?? ''),
  );
  const [serviceType, setServiceType] = useState<ServiceType | ''>(
    quote?.serviceType ?? recipients.find((r) => r.key === initialRecipient)?.service ?? '',
  );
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
              disabled={quote !== null || lockRecipient}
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
