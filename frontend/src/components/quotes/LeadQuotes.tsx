import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client';
import { convertCustomer, setCustomerStatus } from '../../api/customers';
import { createJob, listTechnicians } from '../../api/jobs';
import { listQuotes } from '../../api/quotes';
import { useConfirm } from '../../hooks/useConfirm';
import { useLoad } from '../../hooks/useLoad';
import { formatDateTime, type Account } from '../../types/crm';
import { SERVICE_LABELS, type Customer } from '../../types/customer';
import { formatCents, fromLocalInput, type Job } from '../../types/jobs';
import type { Quote } from '../../types/quotes';
import { QuoteDetail, QuoteEditor, type Recipient } from './QuoteForms';
import { QuoteTag } from './QuoteParts';
import { acceptLeadQuote, quoteActions } from './quoteActions';

/** What scheduling an accepted quote's job did: the lead always converts; the visit may fail. */
export interface ScheduledFromQuote {
  customer: Customer;
  account: Account;
  job: Job | null;
  /** Why the visit wasn't booked, when `job` is null. */
  jobError: string;
}

/**
 * An opportunity's quotes, under its form on the Leads page: list them, write a new one, send
 * or answer them, and schedule the job once one is accepted, without going to another page.
 */
export function LeadQuotes({
  lead,
  onScheduled,
}: {
  lead: Customer;
  /** The lead was converted to an account to book an accepted quote's job. */
  onScheduled: (result: ScheduledFromQuote) => void;
}) {
  const confirm = useConfirm();
  const name = `${lead.firstName} ${lead.lastName}`;
  const { data, setData, errorMessage, reload } = useLoad(
    (signal) => listQuotes({ customerId: lead.id }, signal).then((r) => r.quotes),
    lead.id,
    `We couldn’t load ${name}’s quotes.`,
  );
  const [editing, setEditing] = useState<{ quote: Quote | null } | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  // The accepted quote whose job is being scheduled.
  const [schedulingId, setSchedulingId] = useState<number | null>(null);

  const recipientKey = `lead:${lead.id}`;
  const recipients: Recipient[] = [{ key: recipientKey, name, service: lead.service }];
  const selected = data?.find((q) => q.id === selectedId) ?? null;

  function replace(quote: Quote) {
    setData((current) => {
      const list = current ?? [];
      return list.some((q) => q.id === quote.id)
        ? list.map((q) => (q.id === quote.id ? quote : q))
        : [quote, ...list];
    });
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

  return (
    <section className="customer-form lead-quotes" aria-labelledby="lead-quotes-title">
      <div className="lead-quotes-head">
        <h2 id="lead-quotes-title">Quotes for {name}</h2>
        {!editing && data !== null && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setNotice('');
              setActionError('');
              setSelectedId(null);
              setEditing({ quote: null });
            }}
          >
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

      {editing && (
        <QuoteEditor
          key={editing.quote?.id ?? 'new'}
          quote={editing.quote}
          recipients={recipients}
          initialRecipient={recipientKey}
          lockRecipient
          onCancel={() => setEditing(null)}
          onSaved={(quote, created) => {
            replace(quote);
            setSelectedId(quote.id);
            setEditing(null);
            setNotice(created ? `Saved ${quote.number} as a draft.` : `Saved ${quote.number}.`);
          }}
        />
      )}

      {selected && !editing && schedulingId === selected.id && (
        <ScheduleJobForm
          key={selected.id}
          lead={lead}
          quote={selected}
          onCancel={() => setSchedulingId(null)}
          onScheduled={onScheduled}
        />
      )}

      {selected && !editing && schedulingId !== selected.id && (
        <QuoteDetail
          quote={selected}
          busy={busy}
          technicians={[]}
          onClose={() => setSelectedId(null)}
          onEdit={() => setEditing({ quote: selected })}
          onSchedule={() => {
            setNotice('');
            setActionError('');
            setSchedulingId(selected.id);
          }}
          {...quoteActions(selected, {
            act,
            confirm,
            replace,
            removed: () => {
              setSelectedId(null);
              reload();
            },
          })}
          onAccept={() =>
            act(async () => {
              const quote = await acceptLeadQuote(selected, replace);
              setSchedulingId(quote.id);
              return '';
            })
          }
        />
      )}

      {errorMessage ? (
        <p className="auth-error" role="alert">
          {errorMessage}{' '}
          <button className="btn btn-link" onClick={reload}>
            Try again
          </button>
        </p>
      ) : data === null ? (
        <p className="muted">Loading quotes…</p>
      ) : data.length === 0 ? (
        !editing && <p className="muted">No quotes yet. Write one with “New quote”.</p>
      ) : (
        <div className="customer-table-scroll" role="region" aria-label="Quote list" tabIndex={0}>
          <table className="customer-table quotes-table">
            <thead>
              <tr>
                <th scope="col">Quote</th>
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
              {data.map((q) => (
                <tr key={q.id} aria-selected={q.id === selectedId}>
                  <td>
                    <button
                      className="link-button"
                      onClick={() => {
                        setEditing(null);
                        setSelectedId(q.id);
                        setNotice('');
                        setActionError('');
                      }}
                    >
                      <b>{q.title}</b>
                    </button>
                    <small className="row-sub">{q.number}</small>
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
      )}
    </section>
  );
}

/**
 * Books the visit for a quote a lead or opportunity accepted. Jobs belong to accounts, so this
 * converts them first (qualifying a plain lead on the way); their quotes move with them.
 */
export function ScheduleJobForm({
  lead,
  quote,
  onCancel,
  onScheduled,
}: {
  lead: Customer;
  quote: Quote;
  onCancel: () => void;
  onScheduled: (result: ScheduledFromQuote) => void;
}) {
  const confirm = useConfirm();
  const name = `${lead.firstName} ${lead.lastName}`;
  const technicians = useLoad(
    (signal) => listTechnicians(signal).then((r) => r.technicians),
    true,
    'We couldn’t load the technicians.',
  );
  const [when, setWhen] = useState('');
  const [tech, setTech] = useState('');
  const [notes, setNotes] = useState(`From quote ${quote.number}: ${quote.title}`);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!when) return setError('Choose when the visit is.');
    setError('');
    if (
      !(await confirm(
        `Schedule the job for ${name}? This converts them to an account, subscribed to ` +
          `${SERVICE_LABELS[lead.service]}, and books the ${SERVICE_LABELS[quote.serviceType]} visit.`,
        { confirmLabel: 'Convert and schedule' },
      ))
    )
      return;

    setPending(true);
    let converted: { customer: Customer; account: Account };
    try {
      // Only opportunities convert; a lead who accepted a quote is qualified on the way.
      if (lead.status === 'lead') await setCustomerStatus(lead.id, 'opportunity');
      converted = await convertCustomer(lead.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `We couldn’t convert ${name}. Try again.`);
      setPending(false);
      return;
    }
    // Converted: whatever happens to the visit, the page has to show them as an account now.
    try {
      const { job } = await createJob({
        accountId: converted.account.id,
        serviceType: quote.serviceType,
        scheduledAt: fromLocalInput(when),
        assignedTo: tech ? Number(tech) : null,
        notes,
      });
      onScheduled({ ...converted, job, jobError: '' });
    } catch (err) {
      onScheduled({
        ...converted,
        job: null,
        jobError: err instanceof ApiError ? err.message : 'The request didn’t go through.',
      });
    }
  }

  return (
    <form
      className="customer-form quote-schedule-form"
      onSubmit={submit}
      noValidate
      aria-labelledby="schedule-title"
    >
      <h2 id="schedule-title">
        Schedule the job for {quote.number} · {quote.title}
      </h2>
      <p className="muted">
        {quote.status === 'accepted' && <b>{name} accepted. </b>}
        {SERVICE_LABELS[quote.serviceType]} · {formatCents(quote.totalCents)}. {name} becomes an
        account when the visit is booked.
      </p>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <fieldset disabled={pending}>
        <div className="form-grid">
          <div className="form-field">
            <label htmlFor="schedule-when">Visit time</label>
            <input
              id="schedule-when"
              type="datetime-local"
              value={when}
              required
              onChange={(e) => setWhen(e.target.value)}
            />
          </div>
          <div className="form-field">
            <label htmlFor="schedule-tech">Technician</label>
            <select id="schedule-tech" value={tech} onChange={(e) => setTech(e.target.value)}>
              <option value="">Unassigned</option>
              {(technicians.data ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            {technicians.errorMessage && (
              <small className="field-error">{technicians.errorMessage}</small>
            )}
          </div>
          <div className="form-field span2">
            <label htmlFor="schedule-notes">Notes for the technician</label>
            <textarea
              id="schedule-notes"
              rows={2}
              value={notes}
              maxLength={5000}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <div className="form-actions">
          <button className="btn btn-primary" type="submit">
            {pending ? 'Scheduling…' : 'Convert and schedule'}
          </button>
          <button className="btn" type="button" onClick={onCancel}>
            Book it later
          </button>
        </div>
      </fieldset>
    </form>
  );
}
