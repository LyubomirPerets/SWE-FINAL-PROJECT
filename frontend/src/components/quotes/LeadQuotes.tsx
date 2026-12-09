import { useState } from 'react';
import { ApiError } from '../../api/client';
import { listQuotes } from '../../api/quotes';
import { useConfirm } from '../../hooks/useConfirm';
import { useLoad } from '../../hooks/useLoad';
import { formatDateTime } from '../../types/crm';
import type { Customer } from '../../types/customer';
import { formatCents } from '../../types/jobs';
import type { Quote } from '../../types/quotes';
import { QuoteDetail, QuoteEditor, type Recipient } from './QuoteForms';
import { QuoteTag } from './QuoteParts';
import { quoteActions } from './quoteActions';

/**
 * An opportunity's quotes, under its form on the Leads page: list them, write a new one, and
 * send or answer them, without going to the Quotes page.
 */
export function LeadQuotes({ lead }: { lead: Customer }) {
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

      {selected && !editing && (
        <QuoteDetail
          quote={selected}
          busy={busy}
          technicians={[]}
          onClose={() => setSelectedId(null)}
          onEdit={() => setEditing({ quote: selected })}
          {...quoteActions(selected, {
            act,
            confirm,
            replace,
            removed: () => {
              setSelectedId(null);
              reload();
            },
          })}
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
