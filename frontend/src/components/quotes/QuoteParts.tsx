import { useState } from 'react';
import { answerQuote } from '../../api/quotes';
import { ApiError } from '../../api/client';
import { useConfirm } from '../../hooks/useConfirm';
import { SERVICE_LABELS } from '../../types/customer';
import { formatCents } from '../../types/jobs';
import { QUOTE_STATUS_LABELS, validity, type Quote, type QuoteStatus } from '../../types/quotes';
import './quotes.css';

export function QuoteTag({ status }: { status: QuoteStatus }) {
  return <span className={`tag tag-quote-${status}`}>{QUOTE_STATUS_LABELS[status]}</span>;
}

const qty = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** The priced lines and the total. */
export function QuoteLinesTable({ quote }: { quote: Quote }) {
  return (
    <table className="quote-lines">
      <caption className="visually-hidden">
        {quote.number} line items, total {formatCents(quote.totalCents)}
      </caption>
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col" className="num">
            Qty
          </th>
          <th scope="col" className="num">
            Unit price
          </th>
          <th scope="col" className="num">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {quote.lines.map((l) => (
          <tr key={l.id}>
            <td>{l.description}</td>
            <td className="num">{qty(l.quantity)}</td>
            <td className="num">{formatCents(l.unitPriceCents)}</td>
            <td className="num">{formatCents(l.amountCents)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={3}>
            Total
          </th>
          <td className="num">{formatCents(quote.totalCents)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** The customer's quotes in the portal, with yes/no on the ones waiting for an answer. */
export function PortalQuotes({
  quotes,
  showAccount,
  onAnswered,
}: {
  quotes: Quote[];
  showAccount: boolean;
  onAnswered: (quote: Quote) => void;
}) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');

  async function answer(quote: Quote, choice: 'accept' | 'decline') {
    const ok = await confirm(
      choice === 'accept'
        ? `Accept “${quote.title}” for ${formatCents(quote.totalCents)}? The office will contact you to book the visit.`
        : `Decline “${quote.title}”? We’ll let the office know.`,
      {
        confirmLabel: choice === 'accept' ? 'Accept quote' : 'Decline quote',
        danger: choice === 'decline',
      },
    );
    if (!ok) return;
    setBusy(quote.id);
    setError('');
    try {
      onAnswered((await answerQuote(quote.id, choice)).quote);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t go through. Try again.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="quotes-title" className="portal-section">
      <h2 id="quotes-title">Quotes</h2>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <ul className="portal-list portal-quotes">
        {quotes.map((q) => {
          const expiry = validity(q);
          return (
            <li key={q.id}>
              <div className="portal-quote-head">
                <div>
                  <b>
                    {q.title} · {formatCents(q.totalCents)}
                  </b>
                  <small>
                    {q.number} · {SERVICE_LABELS[q.serviceType]}
                    {showAccount && ` at ${q.recipientName}`}
                    {expiry && ` · ${expiry}`}
                  </small>
                </div>
                <div className="customer-actions">
                  <QuoteTag status={q.status} />
                  {q.status === 'sent' && (
                    <>
                      <button
                        className="btn btn-primary"
                        disabled={busy !== null}
                        onClick={() => answer(q, 'accept')}
                        aria-label={`Accept ${q.number}`}
                      >
                        Accept
                      </button>
                      <button
                        className="btn"
                        disabled={busy !== null}
                        onClick={() => answer(q, 'decline')}
                        aria-label={`Decline ${q.number}`}
                      >
                        Decline
                      </button>
                    </>
                  )}
                </div>
              </div>
              <details>
                <summary>See what’s included</summary>
                <QuoteLinesTable quote={q} />
                {q.notes && <p className="quote-notes">{q.notes}</p>}
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
