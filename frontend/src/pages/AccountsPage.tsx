import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { createAccount, listAccounts } from '../api/accounts';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { ExportLink } from '../components/ExportLink';
import { EntityForm } from '../components/EntityForm';
import { ACCOUNT_FIELDS, EMPTY_ACCOUNT } from '../lib/forms';
import { useAuth } from '../hooks/useAuth';
import { useLoad } from '../hooks/useLoad';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import { ACCOUNT_STATUS_LABELS, cityLine, formatDate, type AccountStatus } from '../types/crm';
import './DashboardPage.css';
import './CrmPages.css';

type Kind = '' | 'business' | 'individual';

export function AccountsPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const canEdit = auth.user?.role === 'associate' || auth.user?.role === 'manager';
  const { data, errorMessage, reload } = useLoad(
    (signal) => listAccounts(signal).then((r) => r.accounts),
    'all',
    'We couldn’t load accounts. Try again.',
  );
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('');
  const [status, setStatus] = useState<AccountStatus | ''>('');
  const [creating, setCreating] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter((a) => {
      const haystack = [
        a.name,
        a.address1,
        a.city,
        a.state,
        a.zipcode,
        ...a.services.map((s) => s.name),
      ]
        .join(' ')
        .toLowerCase();
      return (
        (!q || haystack.includes(q)) &&
        (!kind || (kind === 'business') === a.isBusiness) &&
        (!status || a.status === status)
      );
    });
  }, [data, query, kind, status]);
  const pagination = usePagination(visible, `${query}|${kind}|${status}`);

  return (
    <div className="app-shell">
      <title>Accounts | Lyra</title>
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>Accounts</h1>
            <p>Businesses and households, with their contacts, services and files.</p>
          </div>
          {canEdit && (
            <div className="page-actions">
              <Link className="btn" to="/import?kind=accounts">
                Import CSV
              </Link>
              <ExportLink name="accounts" />
              <button
                className="btn btn-primary"
                disabled={data === null || creating}
                onClick={() => setCreating(true)}
              >
                Add account
              </button>
            </div>
          )}
        </div>

        {creating && (
          <EntityForm
            idPrefix="account"
            title="New account"
            fields={ACCOUNT_FIELDS}
            initial={EMPTY_ACCOUNT}
            submitLabel="Add account"
            onCancel={() => setCreating(false)}
            onSubmit={async (values) => {
              const { account } = await createAccount(values);
              await navigate(`/accounts/${account.id}`);
            }}
          />
        )}

        <div className="filters">
          <input
            type="search"
            placeholder="Search by name, address, or service"
            aria-label="Search accounts"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label="Filter by account type"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            <option value="">All accounts</option>
            <option value="business">Businesses</option>
            <option value="individual">Individuals</option>
          </select>
          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => setStatus(e.target.value as AccountStatus | '')}
          >
            <option value="">All statuses</option>
            {Object.entries(ACCOUNT_STATUS_LABELS).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {data !== null && !errorMessage && (
          <p className="customer-count">
            {query || kind || status
              ? `${visible.length} of ${data.length} accounts`
              : `${data.length} total`}
          </p>
        )}

        {errorMessage ? (
          <div className="auth-error" role="alert">
            {errorMessage}{' '}
            <button className="btn btn-link" onClick={reload}>
              Retry
            </button>
          </div>
        ) : data === null ? (
          <p className="muted" role="status">
            Loading accounts…
          </p>
        ) : visible.length === 0 ? (
          <div className="customer-empty">
            <h2>{data.length === 0 ? 'No accounts yet' : 'No matching accounts'}</h2>
            <p>
              {data.length === 0
                ? canEdit
                  ? 'Add your first account to track its contacts and services.'
                  : 'Accounts added by your office team will appear here.'
                : 'Try a different search or clear the filters.'}
            </p>
          </div>
        ) : (
          <>
            <div
              className="customer-table-scroll"
              role="region"
              aria-label="Account list"
              tabIndex={0}
            >
              <table className="customer-table">
                <caption className="visually-hidden">Accounts</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Status</th>
                    <th scope="col">Start date</th>
                    <th scope="col">End date</th>
                    <th scope="col" className="hide-sm">
                      Location
                    </th>
                    <th scope="col">Contacts</th>
                    <th scope="col">Services</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((a) => (
                    <tr key={a.id}>
                      <td>
                        <Link className="row-link" to={`/accounts/${a.id}`}>
                          {a.name}
                        </Link>
                        {a.address1 && <small>{a.address1}</small>}
                      </td>
                      <td>
                        <span className={`tag ${a.isBusiness ? 'tag-business' : 'tag-individual'}`}>
                          {a.isBusiness ? 'Business' : 'Individual'}
                        </span>
                      </td>
                      <td>
                        <span className={`tag tag-account-${a.status}`}>
                          {ACCOUNT_STATUS_LABELS[a.status]}
                        </span>
                      </td>
                      <td className="nowrap">{formatDate(a.startDate)}</td>
                      <td className="nowrap">{formatDate(a.endDate)}</td>
                      <td className="hide-sm">{cityLine(a) || '—'}</td>
                      <td>{a.contactCount}</td>
                      <td>
                        {a.services.length === 0 ? (
                          '—'
                        ) : (
                          <span className="chip-list">
                            {a.services.map((s) => (
                              <span key={s.id} className="chip">
                                {s.name}
                              </span>
                            ))}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} noun="accounts" />
          </>
        )}
      </main>
    </div>
  );
}
