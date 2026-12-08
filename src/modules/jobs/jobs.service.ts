import { pool } from '../../db/pool.js';
import { deleteRow, insertRow, isForeignKeyViolation, updateRow } from '../../lib/http.js';
import type { TradeKey } from '../../lib/trades.js';
import type { CreateJobInput, ListJobsQuery, UpdateJobInput, jobStatuses } from './jobs.schema.js';

export interface Job {
  id: number;
  accountId: number;
  accountName: string;
  /** One line, for the technician driving there. null if the account has no address. */
  address: string | null;
  serviceType: TradeKey;
  scheduledAt: string;
  assignedTo: number | null;
  technicianName: string | null;
  status: (typeof jobStatuses)[number];
  notes: string | null;
  /** The job's current invoice (void ones left out), if it has one. */
  invoice: { id: number; amountCents: number; status: 'open' | 'paid' } | null;
  /** When the customer was reminded of this visit, if they have been. */
  reminderSentAt: string | null;
  /** When work began and finished, stamped as the status moves. */
  startedAt: string | null;
  completedAt: string | null;
  /** The repeating series this visit belongs to, if any. */
  series: {
    id: number;
    frequency: 'weekly' | 'biweekly' | 'monthly' | 'yearly';
    /** YYYY-MM-DD, or null for "until stopped". */
    endsOn: string | null;
    stopped: boolean;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Technician {
  id: number;
  name: string;
}

interface JobRow {
  id: string;
  account_id: string;
  account_name: string;
  address: string | null;
  service_type: TradeKey;
  scheduled_at: Date;
  assigned_to: string | null;
  technician_name: string | null;
  status: Job['status'];
  notes: string | null;
  invoice: Job['invoice'];
  reminder_sent_at: Date | null;
  started_at: Date | null;
  completed_at: Date | null;
  series: Job['series'];
  created_at: Date;
  updated_at: Date;
}

/** The account or technician a job points at doesn't exist (or isn't a technician). */
export class JobReferenceError extends Error {
  constructor(readonly field: 'accountId' | 'assignedTo') {
    super(field === 'accountId' ? 'Account not found' : 'Choose a technician');
  }
}

const columns = {
  accountId: 'account_id',
  serviceType: 'service_type',
  scheduledAt: 'scheduled_at',
  assignedTo: 'assigned_to',
  status: 'status',
  notes: 'notes',
};

const SELECT = `SELECT j.id, j.account_id, a.name AS account_name,
  NULLIF(concat_ws(', ', a.address_1, a.address_2, a.city,
                   NULLIF(concat_ws(' ', a.state, a.zipcode), '')), '') AS address,
  j.service_type, j.scheduled_at, j.assigned_to, u.name AS technician_name, j.status, j.notes,
  CASE WHEN i.id IS NULL THEN NULL
       ELSE json_build_object('id', i.id, 'amountCents', i.amount_cents, 'status', i.status)
  END AS invoice,
  j.reminder_sent_at, j.started_at, j.completed_at, j.created_at, j.updated_at,
  CASE WHEN s.id IS NULL THEN NULL
       ELSE json_build_object('id', s.id, 'frequency', s.frequency,
              'endsOn', to_char(s.ends_on, 'YYYY-MM-DD'), 'stopped', s.stopped_at IS NOT NULL)
  END AS series
  FROM jobs j
  JOIN accounts a ON a.id = j.account_id
  LEFT JOIN users u ON u.id = j.assigned_to
  LEFT JOIN job_series s ON s.id = j.series_id
  LEFT JOIN invoices i ON i.job_id = j.id AND i.status <> 'void'`;

function toJob(row: JobRow): Job {
  return {
    id: Number(row.id),
    accountId: Number(row.account_id),
    accountName: row.account_name,
    address: row.address,
    serviceType: row.service_type,
    scheduledAt: row.scheduled_at.toISOString(),
    assignedTo: row.assigned_to === null ? null : Number(row.assigned_to),
    technicianName: row.technician_name,
    status: row.status,
    notes: row.notes,
    invoice: row.invoice,
    reminderSentAt: row.reminder_sent_at?.toISOString() ?? null,
    startedAt: row.started_at?.toISOString() ?? null,
    completedAt: row.completed_at?.toISOString() ?? null,
    series: row.series ? { ...row.series, id: Number(row.series.id) } : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * Jobs in schedule order, filtered by the query. `onlyFor` limits the list to one
 * technician's jobs, whatever the query asks for.
 */
export async function listJobs(query: ListJobsQuery, onlyFor?: number): Promise<Job[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (onlyFor !== undefined) add('j.assigned_to = ?', onlyFor);
  else if (query.assignedTo !== undefined) add('j.assigned_to = ?', query.assignedTo);
  if (query.status) add('j.status = ?', query.status);
  if (query.accountId !== undefined) add('j.account_id = ?', query.accountId);
  if (query.from) add('j.scheduled_at >= ?', query.from);
  if (query.to) add('j.scheduled_at < ?', query.to);
  const { rows } = await pool.query<JobRow>(
    `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY j.scheduled_at, j.id`,
    params,
  );
  return rows.map(toJob);
}

export async function getJob(id: number): Promise<Job | null> {
  const { rows } = await pool.query<JobRow>(`${SELECT} WHERE j.id = $1`, [id]);
  return rows[0] ? toJob(rows[0]) : null;
}

/** Staff who can be assigned jobs. */
export async function listTechnicians(): Promise<Technician[]> {
  const { rows } = await pool.query<{ id: string; name: string }>(
    `SELECT id, name FROM users WHERE role = 'technician' AND deactivated_at IS NULL
      ORDER BY lower(name), id`,
  );
  return rows.map((r) => ({ id: Number(r.id), name: r.name }));
}

export async function checkTechnician(assignedTo: number | null | undefined): Promise<void> {
  if (assignedTo == null) return;
  const { rowCount } = await pool.query(
    `SELECT 1 FROM users WHERE id = $1 AND role = 'technician' AND deactivated_at IS NULL`,
    [assignedTo],
  );
  if (!rowCount) throw new JobReferenceError('assignedTo');
}

/**
 * Keeps started_at and completed_at in step with the status. A job that's started keeps
 * its first start time; going back to scheduled clears both; only completed jobs have a
 * completed_at.
 */
async function stampStatusTimes(id: number): Promise<void> {
  await pool.query(
    `UPDATE jobs SET
       started_at = CASE status
         WHEN 'scheduled' THEN NULL
         WHEN 'in_progress' THEN COALESCE(started_at, now())
         ELSE started_at END,
       completed_at = CASE WHEN status = 'completed' THEN COALESCE(completed_at, now()) END
     WHERE id = $1`,
    [id],
  );
}

export async function createJob(input: CreateJobInput, createdBy: number): Promise<Job> {
  await checkTechnician(input.assignedTo);
  try {
    const id = await insertRow(
      'jobs',
      { ...columns, createdBy: 'created_by' },
      {
        ...input,
        createdBy,
      },
    );
    if (input.status && input.status !== 'scheduled') await stampStatusTimes(id);
    return (await getJob(id))!;
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new JobReferenceError('accountId');
    throw err;
  }
}

/** Returns null if there's no job with that id. */
export async function updateJob(id: number, input: UpdateJobInput): Promise<Job | null> {
  // Keeping a removed technician on an old job is fine; newly picking one isn't.
  const { rows } = await pool.query<{ assigned_to: string | null }>(
    'SELECT assigned_to FROM jobs WHERE id = $1',
    [id],
  );
  if (rows[0] && input.assignedTo != null && Number(rows[0].assigned_to) !== input.assignedTo)
    await checkTechnician(input.assignedTo);
  try {
    if (!(await updateRow('jobs', id, columns, input))) return null;
    if (input.status !== undefined) await stampStatusTimes(id);
    // A new date gets its own reminder.
    if (input.scheduledAt !== undefined) {
      await pool.query('UPDATE jobs SET reminder_sent_at = NULL WHERE id = $1', [id]);
    }
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new JobReferenceError('accountId');
    throw err;
  }
  return getJob(id);
}

export function deleteJob(id: number): Promise<boolean> {
  return deleteRow('jobs', id);
}
