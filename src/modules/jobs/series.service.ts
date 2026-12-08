// Repeating visits. A series books its visits as ordinary jobs, a little ahead of time
// (HORIZON), and the daily cron run tops it up. Each visit is numbered (series_index), and
// generated_through records how far the series has got, so a visit someone deleted by hand
// is never booked again.
import type { PoolClient } from 'pg';
import { pool } from '../../db/pool.js';
import type { TradeKey } from '../../lib/trades.js';
import { BUSINESS_TZ } from '../metrics/metrics.service.js';
import { checkTechnician, getJob, type Job } from './jobs.service.js';

export const frequencies = ['weekly', 'biweekly', 'monthly', 'yearly'] as const;
export type Frequency = (typeof frequencies)[number];

const STEP: Record<Frequency, string> = {
  weekly: '7 days',
  biweekly: '14 days',
  monthly: '1 month',
  yearly: '1 year',
};
/** How far ahead visits are booked. A yearly series always has its next visit booked. */
const HORIZON: Record<Frequency, string> = {
  weekly: '60 days',
  biweekly: '60 days',
  monthly: '60 days',
  yearly: '400 days',
};

export class SeriesError extends Error {}

interface SeriesRow {
  id: string;
  account_id: string;
  service_type: TradeKey;
  assigned_to: string | null;
  frequency: Frequency;
  notes: string | null;
  ends_on: string | null;
  generated_through: number;
  created_by: string | null;
}

/**
 * Books a series' visits up to its horizon (and its end date). Visits whose time has
 * already passed are skipped, except the first, which is always booked as asked.
 * Returns how many visits were added.
 */
async function extend(client: PoolClient, seriesId: number): Promise<number> {
  const { rows } = await client.query<SeriesRow>(
    `SELECT id, account_id, service_type, assigned_to, frequency, notes,
            to_char(ends_on, 'YYYY-MM-DD') AS ends_on, generated_through, created_by
       FROM job_series WHERE id = $1 AND stopped_at IS NULL FOR UPDATE`,
    [seriesId],
  );
  const s = rows[0];
  if (!s) return 0;
  // Each visit is start + n steps in local time, so 9:00 stays 9:00 across daylight saving
  // and a monthly visit on the 31st lands on the last day of shorter months.
  const { rows: visits } = await client.query<{ n: number; at: Date; past: boolean }>(
    `SELECT n, at, at < now() AS past
       FROM job_series s,
            generate_series(s.generated_through + 1, s.generated_through + 500) AS n,
            LATERAL (SELECT ((s.starts_at AT TIME ZONE $2) + n * $3::interval) AT TIME ZONE $2
                       AS at) v
      WHERE s.id = $1
        AND v.at <= greatest(now(), s.starts_at) + $4::interval
        AND (s.ends_on IS NULL OR (v.at AT TIME ZONE $2)::date <= s.ends_on)
      ORDER BY n`,
    [seriesId, BUSINESS_TZ, STEP[s.frequency], HORIZON[s.frequency]],
  );
  let added = 0;
  for (const v of visits) {
    if (v.past && v.n > 0) continue;
    const { rowCount } = await client.query(
      `INSERT INTO jobs (account_id, service_type, scheduled_at, assigned_to, status, notes,
         created_by, series_id, series_index)
       VALUES ($1, $2, $3, $4, 'scheduled', $5, $6, $7, $8)
       ON CONFLICT (series_id, series_index) WHERE series_id IS NOT NULL DO NOTHING`,
      [s.account_id, s.service_type, v.at, s.assigned_to, s.notes, s.created_by, s.id, v.n],
    );
    added += rowCount ?? 0;
  }
  if (visits.length) {
    await client.query('UPDATE job_series SET generated_through = $2 WHERE id = $1', [
      seriesId,
      visits.at(-1)!.n,
    ]);
  }
  return added;
}

async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface CreateSeriesInput {
  accountId: number;
  serviceType: TradeKey;
  scheduledAt: string;
  assignedTo?: number | null;
  notes?: string | null;
  frequency: Frequency;
  endsOn?: string | null;
}

/** Starts a series; its first visit is at scheduledAt. Returns that first visit. */
export async function createSeries(
  input: CreateSeriesInput,
  createdBy: number,
): Promise<{ job: Job; booked: number }> {
  await checkTechnician(input.assignedTo);
  const { jobId, booked } = await inTransaction(async (client) => {
    const { rows } = await client.query<{ id: string; first_day: string }>(
      `INSERT INTO job_series (account_id, service_type, assigned_to, frequency, starts_at,
         ends_on, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, to_char($5::timestamptz AT TIME ZONE $9, 'YYYY-MM-DD') AS first_day`,
      [
        input.accountId,
        input.serviceType,
        input.assignedTo ?? null,
        input.frequency,
        input.scheduledAt,
        input.endsOn ?? null,
        input.notes ?? null,
        createdBy,
        BUSINESS_TZ,
      ],
    );
    const seriesId = Number(rows[0]!.id);
    if (input.endsOn && input.endsOn < rows[0]!.first_day)
      throw new SeriesError('The end date is before the first visit.');
    const booked = await extend(client, seriesId);
    const first = await client.query<{ id: string }>(
      'SELECT id FROM jobs WHERE series_id = $1 AND series_index = 0',
      [seriesId],
    );
    return { jobId: Number(first.rows[0]!.id), booked };
  });
  return { job: (await getJob(jobId))!, booked };
}

/** Tops up every running series. Called by the daily cron run. Returns visits added. */
export async function extendAllSeries(): Promise<number> {
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM job_series WHERE stopped_at IS NULL ORDER BY id',
  );
  let added = 0;
  for (const r of rows) added += await inTransaction((client) => extend(client, Number(r.id)));
  return added;
}

/**
 * Upcoming visits that can still be changed or dropped: scheduled, not yet due, and not
 * invoiced. Visits already done, under way, or edited into another status are left alone.
 */
const UPCOMING = `series_id = $1 AND status = 'scheduled' AND scheduled_at > now()
  AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id = jobs.id)`;

export interface UpdateSeriesInput {
  assignedTo?: number | null;
  notes?: string | null;
  /** YYYY-MM-DD; null to run until stopped. */
  endsOn?: string | null;
}

/**
 * Changes all upcoming visits in a series (technician, notes) and/or its end date.
 * Visits past a new end date are removed. Returns null if there's no such series.
 */
export async function updateSeries(
  id: number,
  input: UpdateSeriesInput,
): Promise<{ updated: number; removed: number; added: number } | null> {
  if (input.assignedTo !== undefined) await checkTechnician(input.assignedTo);
  return inTransaction(async (client) => {
    const { rows } = await client.query<{ stopped: boolean; first_day: string }>(
      `SELECT stopped_at IS NOT NULL AS stopped,
              to_char(starts_at AT TIME ZONE $2, 'YYYY-MM-DD') AS first_day
         FROM job_series WHERE id = $1 FOR UPDATE`,
      [id, BUSINESS_TZ],
    );
    if (!rows[0]) return null;
    if (rows[0].stopped) throw new SeriesError('This series was stopped.');
    if (input.endsOn && input.endsOn < rows[0].first_day)
      throw new SeriesError('The end date is before the first visit.');

    const sets: string[] = [];
    const params: unknown[] = [id];
    const set = (column: string, value: unknown) => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (input.assignedTo !== undefined) set('assigned_to', input.assignedTo);
    if (input.notes !== undefined) set('notes', input.notes);
    if (input.endsOn !== undefined) set('ends_on', input.endsOn);
    if (sets.length)
      await client.query(
        `UPDATE job_series SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`,
        params,
      );

    // Drop visits past a new end date first, so they aren't counted as updated.
    let removed = 0;
    if (input.endsOn) {
      const res = await client.query(
        `DELETE FROM jobs WHERE ${UPCOMING} AND (scheduled_at AT TIME ZONE $3)::date > $2`,
        [id, input.endsOn, BUSINESS_TZ],
      );
      removed = res.rowCount ?? 0;
      // Those visits no longer count as booked, so moving the end date out again rebooks
      // them. (Visits deleted by hand before the end date stay deleted.)
      await client.query(
        `UPDATE job_series s SET generated_through = least(s.generated_through, (
           SELECT coalesce(max(n), -1) FROM generate_series(0, s.generated_through) AS n
            WHERE (((s.starts_at AT TIME ZONE $3) + n * CASE s.frequency
                     WHEN 'weekly' THEN interval '7 days' WHEN 'biweekly' THEN interval '14 days'
                     WHEN 'monthly' THEN interval '1 month' ELSE interval '1 year' END))::date <= $2))
          WHERE s.id = $1`,
        [id, input.endsOn, BUSINESS_TZ],
      );
    }
    let updated = 0;
    const jobSets = sets.filter((s) => !s.startsWith('ends_on'));
    if (jobSets.length) {
      const res = await client.query(
        `UPDATE jobs SET ${jobSets.join(', ')}, updated_at = now() WHERE ${UPCOMING}`,
        params.slice(0, jobSets.length + 1),
      );
      updated = res.rowCount ?? 0;
    }
    // A later (or no) end date may have room for more visits now.
    const added = await extend(client, id);
    return { updated, removed, added };
  });
}

/** Stops a series: no more visits get booked, and upcoming ones are removed. */
export async function stopSeries(id: number): Promise<{ removed: number } | null> {
  return inTransaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE job_series SET stopped_at = COALESCE(stopped_at, now()), updated_at = now()
        WHERE id = $1`,
      [id],
    );
    if (!rowCount) return null;
    const res = await client.query(`DELETE FROM jobs WHERE ${UPCOMING}`, [id]);
    return { removed: res.rowCount ?? 0 };
  });
}
