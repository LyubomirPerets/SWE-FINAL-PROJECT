import { useMemo, useState } from 'react';
import { ApiError } from '../api/client';
import { cancelRequest, getPortal, sendRequest } from '../api/portal';
import { AppHeader } from '../components/AppHeader';
import { EntityForm } from '../components/EntityForm';
import { useAuth } from '../hooks/useAuth';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import type { FieldDef } from '../lib/forms';
import { formatDate, formatDateTime } from '../types/crm';
import { SERVICE_LABELS } from '../types/customer';
import { JOB_STATUS_LABELS } from '../types/jobs';
import {
  REQUEST_STATUS_LABELS,
  type PortalSummary,
  type PortalVisit,
  type RequestInput,
} from '../types/portal';
import './DashboardPage.css';
import './CrmPages.css';
import './PortalPage.css';

interface RequestForm extends Record<string, string> {
  accountId: string;
  serviceType: string;
  preferredDate: string;
  details: string;
  phone: string;
  address: string;
}

const isUpcoming = (v: PortalVisit) => v.status === 'scheduled' || v.status === 'in_progress';

export function PortalPage() {
  const auth = useAuth();
  const confirm = useConfirm();
  const { data, setData, errorMessage, reload } = useLoad(
    (signal) => getPortal(signal),
    auth.user?.emailVerified ?? false,
    'We couldn’t load your page. Try again.',
  );
  const [requesting, setRequesting] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [cancelling, setCancelling] = useState<number | null>(null);

  const linked = (data?.accounts.length ?? 0) > 0;
  const upcoming = useMemo(() => data?.visits.filter(isUpcoming) ?? [], [data]);
  const past = useMemo(() => (data?.visits.filter((v) => !isUpcoming(v)) ?? []).reverse(), [data]);
  const firstName = auth.user?.name.split(' ')[0] ?? '';

  const fields = useMemo<FieldDef[]>(() => {
    const accounts = data?.accounts ?? [];
    return [
      ...(accounts.length > 1
        ? [
            {
              key: 'accountId',
              label: 'Property',
              type: 'select',
              required: true,
              options: {
                '': 'Choose a property',
                ...Object.fromEntries(accounts.map((a) => [String(a.id), a.name])),
              },
            } as const,
          ]
        : []),
      { key: 'serviceType', label: 'What do you need?', type: 'select', options: SERVICE_LABELS },
      { key: 'preferredDate', label: 'Preferred date (optional)', type: 'date' },
      ...(linked
        ? []
        : [
            { key: 'phone', label: 'Phone (optional)', type: 'tel' } as const,
            { key: 'address', label: 'Address where the work is', wide: true } as const,
          ]),
      { key: 'details', label: 'Tell us more', type: 'textarea', wide: true, required: true },
    ];
  }, [data, linked]);

  async function submitRequest(values: RequestForm) {
    const input: RequestInput = {
      serviceType: values.serviceType,
      details: values.details,
      ...(values.accountId ? { accountId: Number(values.accountId) } : {}),
      ...(values.preferredDate ? { preferredDate: values.preferredDate } : {}),
      ...(values.phone ? { phone: values.phone } : {}),
      ...(values.address ? { address: values.address } : {}),
    };
    const { request, lead } = await sendRequest(input);
    setData((current: PortalSummary | null) =>
      current
        ? {
            ...current,
            requests: request ? [request, ...current.requests] : current.requests,
            leads: lead ? [lead, ...current.leads] : current.leads,
          }
        : current,
    );
    setRequesting(false);
    setActionError('');
    setNotice(
      request
        ? 'Request sent. We’ll let you know when it’s scheduled.'
        : 'Thanks! Our team will contact you about your request.',
    );
  }

  async function cancel(id: number) {
    const ok = await confirm('Cancel this request?', {
      confirmLabel: 'Cancel request',
      danger: true,
    });
    if (!ok) return;
    setCancelling(id);
    setNotice('');
    setActionError('');
    try {
      const { request } = await cancelRequest(id);
      setData((current) =>
        current
          ? {
              ...current,
              requests: current.requests.map((r) => (r.id === id ? request : r)),
            }
          : current,
      );
      setNotice('Request cancelled.');
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'We couldn’t cancel that request.');
    } finally {
      setCancelling(null);
    }
  }

  return (
    <div className="app-shell">
      <title>Your services | Lyra</title>
      <AppHeader />
      <main className="app-main">
        <div className="page-title">
          <div>
            <h1>Hi {firstName}</h1>
            <p>Your visits, requests and properties in one place.</p>
          </div>
          {data?.emailVerified && (
            <button
              className="btn btn-primary"
              disabled={requesting}
              onClick={() => {
                setNotice('');
                setRequesting(true);
              }}
            >
              Request service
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

        {requesting && (
          <EntityForm<RequestForm>
            idPrefix="request"
            title="Request service"
            fields={fields}
            initial={{
              accountId: '',
              serviceType: 'hvac',
              preferredDate: '',
              details: '',
              phone: '',
              address: '',
            }}
            submitLabel="Send request"
            onCancel={() => setRequesting(false)}
            onSubmit={submitRequest}
          />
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
            Loading…
          </p>
        ) : !data.emailVerified ? (
          <div className="customer-empty">
            <h2>Confirm your email to get started</h2>
            <p>
              Once your email is confirmed, you can request service, and if you’re already a client,
              your visits will show up here.
            </p>
          </div>
        ) : (
          <>
            {linked ? (
              <section aria-labelledby="properties-title" className="portal-section">
                <h2 id="properties-title">
                  Your {data.accounts.length > 1 ? 'properties' : 'property'}
                </h2>
                <div className="portal-cards">
                  {data.accounts.map((a) => (
                    <article key={a.id} className="portal-card">
                      <h3>{a.name}</h3>
                      {a.address && <p>{a.address}</p>}
                      {a.services.length > 0 && (
                        <ul className="chip-list" aria-label="Services">
                          {a.services.map((s) => (
                            <li key={s} className="chip">
                              {s}
                            </li>
                          ))}
                        </ul>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            ) : (
              <div className="customer-empty">
                <h2>Welcome to Lyra</h2>
                <p>
                  Tell us what you need and our team will get back to you. Already a client? Ask the
                  office to add {auth.user?.email} to your account, and your visits will appear
                  here.
                </p>
              </div>
            )}

            {linked && (
              <section aria-labelledby="upcoming-title" className="portal-section">
                <h2 id="upcoming-title">Upcoming visits</h2>
                {upcoming.length === 0 ? (
                  <p className="muted">No visits scheduled.</p>
                ) : (
                  <VisitList visits={upcoming} showAccount={data.accounts.length > 1} />
                )}
              </section>
            )}

            {(data.requests.length > 0 || data.leads.length > 0) && (
              <section aria-labelledby="requests-title" className="portal-section">
                <h2 id="requests-title">Your requests</h2>
                <ul className="portal-list">
                  {data.leads.map((l) => (
                    <li key={`lead-${l.id}`}>
                      <div>
                        <b>{SERVICE_LABELS[l.serviceType]}</b>
                        <small>Sent {formatDateTime(l.createdAt)}</small>
                      </div>
                      <span className="tag tag-request-open">Our team will contact you</span>
                    </li>
                  ))}
                  {data.requests.map((r) => (
                    <li key={r.id}>
                      <div>
                        <b>
                          {SERVICE_LABELS[r.serviceType]}
                          {data.accounts.length > 1 && ` at ${r.accountName}`}
                        </b>
                        <small>
                          {r.details}
                          {r.preferredDate && ` · Preferred ${formatDate(r.preferredDate)}`}
                        </small>
                        {r.response && <small className="portal-response">{r.response}</small>}
                      </div>
                      <div className="customer-actions">
                        <span className={`tag tag-request-${r.status}`}>
                          {REQUEST_STATUS_LABELS[r.status]}
                        </span>
                        {r.status === 'open' && (
                          <button
                            className="btn btn-link"
                            disabled={cancelling !== null}
                            onClick={() => cancel(r.id)}
                          >
                            {cancelling === r.id ? 'Cancelling…' : 'Cancel'}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {past.length > 0 && (
              <section aria-labelledby="history-title" className="portal-section">
                <h2 id="history-title">Service history</h2>
                <VisitList visits={past} showAccount={data.accounts.length > 1} />
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function VisitList({ visits, showAccount }: { visits: PortalVisit[]; showAccount: boolean }) {
  return (
    <ul className="portal-list">
      {visits.map((v) => (
        <li key={v.id}>
          <div>
            <b>
              {SERVICE_LABELS[v.serviceType]}
              {showAccount && ` at ${v.accountName}`}
            </b>
            <small>
              {formatDateTime(v.scheduledAt)}
              {v.technicianName && ` · Technician: ${v.technicianName}`}
            </small>
          </div>
          <span className={`tag tag-job-${v.status}`}>{JOB_STATUS_LABELS[v.status]}</span>
        </li>
      ))}
    </ul>
  );
}
