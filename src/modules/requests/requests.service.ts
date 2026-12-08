import { pool } from '../../db/pool.js';
import type { TradeKey } from '../../lib/trades.js';
import { createJob, type Job } from '../jobs/jobs.service.js';
import type { ScheduleRequestInput, requestStatuses } from './requests.schema.js';

export interface ServiceRequest {
  id: number;
  accountId: number;
  accountName: string;
  requestedBy: number | null;
  requesterName: string | null;
  requesterEmail: string | null;
  serviceType: TradeKey;
  /** YYYY-MM-DD */
  preferredDate: string | null;
  details: string;
  status: (typeof requestStatuses)[number];
  jobId: number | null;
  response: string | null;
  createdAt: string;
}

interface RequestRow {
  id: string;
  account_id: string;
  account_name: string;
  requested_by: string | null;
  requester_name: string | null;
  requester_email: string | null;
  service_type: TradeKey;
  preferred_date: string | null;
  details: string;
  status: ServiceRequest['status'];
  job_id: string | null;
  response: string | null;
  created_at: Date;
}

const SELECT = `SELECT r.id, r.account_id, a.name AS account_name, r.requested_by,
  u.name AS requester_name, u.email AS requester_email, r.service_type,
  to_char(r.preferred_date, 'YYYY-MM-DD') AS preferred_date, r.details, r.status, r.job_id,
  r.response, r.created_at
  FROM service_requests r
  JOIN accounts a ON a.id = r.account_id
  LEFT JOIN users u ON u.id = r.requested_by`;

const num = (v: string | null) => (v === null ? null : Number(v));

function toRequest(row: RequestRow): ServiceRequest {
  return {
    id: Number(row.id),
    accountId: Number(row.account_id),
    accountName: row.account_name,
    requestedBy: num(row.requested_by),
    requesterName: row.requester_name,
    requesterEmail: row.requester_email,
    serviceType: row.service_type,
    preferredDate: row.preferred_date,
    details: row.details,
    status: row.status,
    jobId: num(row.job_id),
    response: row.response,
    createdAt: row.created_at.toISOString(),
  };
}

/** Requests for the office, oldest first so nothing waits forever. */
export async function listRequests(status?: ServiceRequest['status']): Promise<ServiceRequest[]> {
  const { rows } = await pool.query<RequestRow>(
    `${SELECT} ${status ? 'WHERE r.status = $1' : ''} ORDER BY r.created_at, r.id`,
    status ? [status] : [],
  );
  return rows.map(toRequest);
}

/** A customer's requests on the given accounts, newest first. */
export async function listRequestsForAccounts(accountIds: number[]): Promise<ServiceRequest[]> {
  const { rows } = await pool.query<RequestRow>(
    `${SELECT} WHERE r.account_id = ANY($1) ORDER BY r.created_at DESC, r.id DESC`,
    [accountIds],
  );
  return rows.map(toRequest);
}

export async function getRequest(id: number): Promise<ServiceRequest | null> {
  const { rows } = await pool.query<RequestRow>(`${SELECT} WHERE r.id = $1`, [id]);
  return rows[0] ? toRequest(rows[0]) : null;
}

export async function createRequest(input: {
  accountId: number;
  requestedBy: number;
  serviceType: TradeKey;
  preferredDate?: string;
  details: string;
}): Promise<ServiceRequest> {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO service_requests (account_id, requested_by, service_type, preferred_date, details)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      input.accountId,
      input.requestedBy,
      input.serviceType,
      input.preferredDate ?? null,
      input.details,
    ],
  );
  return (await getRequest(Number(rows[0]!.id)))!;
}

/** The request isn't open any more (already scheduled, declined or cancelled). */
export class RequestClosedError extends Error {
  constructor() {
    super('This request was already handled');
  }
}

/**
 * Moves an open request to another status. Returns null if there's no such request.
 * The status check is in the UPDATE, so two people handling it at once can't both win.
 */
async function closeRequest(
  id: number,
  status: 'scheduled' | 'declined' | 'cancelled',
  extra: { jobId?: number; response?: string } = {},
): Promise<ServiceRequest | null> {
  const { rowCount } = await pool.query(
    `UPDATE service_requests
        SET status = $2, job_id = COALESCE($3, job_id), response = COALESCE($4, response),
            updated_at = now()
      WHERE id = $1 AND status = 'open'`,
    [id, status, extra.jobId ?? null, extra.response ?? null],
  );
  const request = await getRequest(id);
  if (request && !rowCount) throw new RequestClosedError();
  return request;
}

/** Turns an open request into a job for the same account and trade. */
export async function scheduleRequest(
  id: number,
  input: ScheduleRequestInput,
  scheduledBy: number,
): Promise<{ request: ServiceRequest; job: Job } | null> {
  const request = await getRequest(id);
  if (!request) return null;
  if (request.status !== 'open') throw new RequestClosedError();
  const job = await createJob(
    {
      accountId: request.accountId,
      serviceType: request.serviceType,
      scheduledAt: input.scheduledAt,
      assignedTo: input.assignedTo ?? null,
      status: 'scheduled',
      notes: input.notes ?? `Customer request: ${request.details}`,
    },
    scheduledBy,
  );
  try {
    const closed = (await closeRequest(id, 'scheduled', { jobId: job.id }))!;
    // A request from an accepted quote: the quote now points at its visit.
    await pool.query(
      `UPDATE quotes SET job_id = $2
        WHERE id = (SELECT quote_id FROM service_requests WHERE id = $1)`,
      [id, job.id],
    );
    return { request: closed, job };
  } catch (err) {
    // Someone else handled it first: don't leave a duplicate job behind.
    await pool.query('DELETE FROM jobs WHERE id = $1', [job.id]);
    throw err;
  }
}

export const declineRequest = (id: number, response: string) =>
  closeRequest(id, 'declined', { response });

export const cancelRequest = (id: number) => closeRequest(id, 'cancelled');
