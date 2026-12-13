import { useState } from 'react';
import { useShowMore } from './ShowMore';
import { ApiError } from '../api/client';
import { declineRequest, listOpenRequests, scheduleRequest } from '../api/portal';
import { useLoad } from '../hooks/useLoad';
import type { FieldDef } from '../lib/forms';
import { formatDate, formatDateTime } from '../types/crm';
import { SERVICE_LABELS } from '../types/customer';
import { fromLocalInput, type Job, type Technician } from '../types/jobs';
import type { ServiceRequest } from '../types/portal';
import { EntityForm } from './EntityForm';

type Handling = { mode: 'schedule' | 'decline'; request: ServiceRequest } | null;

/**
 * Service requests customers sent from their portal, for the office to schedule as a job
 * or decline. Hidden when there are none.
 */
export function RequestQueue({
  technicians,
  onScheduled,
}: {
  technicians: Technician[];
  onScheduled: (job: Job) => void;
}) {
  const { data, setData, errorMessage, reload } = useLoad(
    (signal) => listOpenRequests(signal).then((r) => r.requests),
    'open',
    'We couldn’t load customer requests.',
  );
  const [handling, setHandling] = useState<Handling>(null);
  const [notice, setNotice] = useState('');
  const capped = useShowMore(data ?? [], 2, 'requests');

  function done(request: ServiceRequest, message: string) {
    setData((current) => current?.filter((r) => r.id !== request.id) ?? null);
    setHandling(null);
    setNotice(message);
  }

  if (errorMessage) {
    return (
      <div className="auth-error" role="alert">
        {errorMessage}{' '}
        <button className="btn btn-link" onClick={reload}>
          Retry
        </button>
      </div>
    );
  }
  if (!data || (data.length === 0 && !notice)) return null;

  const scheduleFields: FieldDef[] = [
    { key: 'scheduledAt', label: 'When', type: 'datetime-local', required: true },
    {
      key: 'assignedTo',
      label: 'Technician',
      type: 'select',
      options: {
        '': 'Not assigned yet',
        ...Object.fromEntries(technicians.map((t) => [String(t.id), t.name])),
      },
    },
  ];
  const declineFields: FieldDef[] = [
    {
      key: 'response',
      label: 'Reason (the customer sees this)',
      type: 'textarea',
      wide: true,
      required: true,
    },
  ];

  return (
    <section className="request-queue" aria-labelledby="request-queue-title">
      <h2 id="request-queue-title">
        Customer requests {data.length > 0 && <span className="count">{data.length}</span>}
      </h2>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {handling?.mode === 'schedule' && (
        <EntityForm<{ scheduledAt: string; assignedTo: string }>
          key={`s${handling.request.id}`}
          idPrefix="schedule-request"
          title={`Schedule ${SERVICE_LABELS[handling.request.serviceType]} for ${handling.request.accountName}`}
          fields={scheduleFields}
          initial={{
            scheduledAt: handling.request.preferredDate
              ? `${handling.request.preferredDate}T09:00`
              : '',
            assignedTo: '',
          }}
          submitLabel="Schedule job"
          onCancel={() => setHandling(null)}
          onSubmit={async (v) => {
            const { request, job } = await scheduleRequest(handling.request.id, {
              scheduledAt: fromLocalInput(v.scheduledAt),
              assignedTo: v.assignedTo ? Number(v.assignedTo) : null,
            });
            onScheduled(job);
            done(request, `Scheduled for ${request.accountName}. The customer can see it now.`);
          }}
        />
      )}
      {handling?.mode === 'decline' && (
        <EntityForm<{ response: string }>
          key={`d${handling.request.id}`}
          idPrefix="decline-request"
          title={`Decline the request from ${handling.request.accountName}`}
          fields={declineFields}
          initial={{ response: '' }}
          submitLabel="Decline request"
          onCancel={() => setHandling(null)}
          onSubmit={async (v) => {
            try {
              const { request } = await declineRequest(handling.request.id, v.response);
              done(request, `Declined the request from ${request.accountName}.`);
            } catch (err) {
              if (err instanceof ApiError && err.status === 409) reload();
              throw err;
            }
          }}
        />
      )}
      {data.length > 0 && (
        <ul className="portal-list">
          {capped.shown.map((r) => (
            <li key={r.id}>
              <div>
                <b>
                  {SERVICE_LABELS[r.serviceType]} for {r.accountName}
                </b>
                <small>
                  {r.details}
                  {r.preferredDate && ` · Prefers ${formatDate(r.preferredDate)}`}
                </small>
                <small>
                  From {r.requesterName ?? 'a customer'}
                  {r.requesterEmail && ` (${r.requesterEmail})`}, {formatDateTime(r.createdAt)}
                </small>
              </div>
              <div className="customer-actions">
                <button
                  className="btn"
                  disabled={handling !== null}
                  onClick={() => {
                    setNotice('');
                    setHandling({ mode: 'schedule', request: r });
                  }}
                >
                  Schedule
                </button>
                <button
                  className="btn btn-link"
                  disabled={handling !== null}
                  onClick={() => {
                    setNotice('');
                    setHandling({ mode: 'decline', request: r });
                  }}
                >
                  Decline
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {capped.toggle}
    </section>
  );
}
