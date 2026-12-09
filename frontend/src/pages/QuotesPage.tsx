import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { listAccounts } from '../api/accounts';
import { ApiError } from '../api/client';
import { listCustomers } from '../api/customers';
import { listTechnicians } from '../api/jobs';
import { listQuotes } from '../api/quotes';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { QuoteTag } from '../components/quotes/QuoteParts';
import { QuoteDetail, QuoteEditor, type Recipient } from '../components/quotes/QuoteForms';
import { ScheduleJobForm, type ScheduledFromQuote } from '../components/quotes/LeadQuotes';
import { acceptLeadQuote, quoteActions } from '../components/quotes/quoteActions';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import { formatDateTime } from '../types/crm';
import { SERVICE_LABELS } from '../types/customer';
import { formatCents } from '../types/jobs';
import type { Quote, QuoteStatus } from '../types/quotes';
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
  const [noticeLink, setNoticeLink] = useState<{ to: string; label: string } | null>(null);
  // The lead's accepted quote whose visit is being booked.
  const [schedulingId, setSchedulingId] = useState<number | null>(null);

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
      const openLeads = new Map(
        leads
          .filter((c) => c.status === 'lead' || c.status === 'opportunity')
          .map((c) => [c.id, c]),
      );
      return { quotes, recipients, technicians, openLeads };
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
  // The lead a selected quote is for, while they're still a lead or opportunity.
  const selectedLead =
    selected && selected.accountId === null && selected.customerId !== null
      ? (data?.openLeads.get(selected.customerId) ?? null)
      : null;

  function scheduled({ customer, account, job, jobError }: ScheduledFromQuote) {
    const name = `${customer.firstName} ${customer.lastName}`;
    setSchedulingId(null);
    setNoticeLink({ to: `/accounts/${account.id}`, label: 'Open the account' });
    setNotice(
      job
        ? `${name} is now an account. The visit is booked for ${formatDateTime(job.scheduledAt)}.`
        : `${name} is now an account.`,
    );
    setActionError(
      job ? '' : `The visit wasn’t booked: ${jobError} Book it from ${name}’s account page.`,
    );
    reload();
  }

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
    setNoticeLink(null);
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
            {noticeLink && (
              <>
                {' '}
                <Link to={noticeLink.to}>{noticeLink.label}</Link>
              </>
            )}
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

        {selected && selectedLead && schedulingId === selected.id && (
          <ScheduleJobForm
            key={selected.id}
            lead={selectedLead}
            quote={selected}
            onCancel={() => setSchedulingId(null)}
            onScheduled={scheduled}
          />
        )}

        {selected && schedulingId !== selected.id && (
          <QuoteDetail
            quote={selected}
            busy={busy}
            technicians={data?.technicians ?? []}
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
            {...(selectedLead && {
              // A lead's answer goes straight to booking the visit, which converts them.
              onAccept: () =>
                act(async () => {
                  const quote = await acceptLeadQuote(selected, replace);
                  setSchedulingId(quote.id);
                  return '';
                }),
              onSchedule: () => {
                setNotice('');
                setActionError('');
                setSchedulingId(selected.id);
              },
            })}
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
                            setSchedulingId(null);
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
