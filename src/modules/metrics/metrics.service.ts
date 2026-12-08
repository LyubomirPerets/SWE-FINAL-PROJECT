// Numbers for the insights page: a manager's overview, a technician's own work, and a
// customer's service history. Everything is aggregated in SQL; nothing loads whole tables.
import { pool } from '../../db/pool.js';
import { trades, type TradeKey } from '../../lib/trades.js';
import { ranges, type RangeKey } from './metrics.schema.js';

/** Days, weeks and months start at midnight here, not in UTC. The business is in NC. */
export const BUSINESS_TZ = 'America/New_York';

export interface Period {
  range: RangeKey;
  bucket: 'day' | 'week' | 'month';
  /** This period: from <= t < to. */
  from: string;
  to: string;
  /** The period of the same length just before it, for "vs last period". */
  previousFrom: string;
}

export interface SeriesPoint {
  /** Local start of the bucket, YYYY-MM-DD. */
  start: string;
  revenueCents: number;
  jobsCompleted: number;
}

const num = (v: string | number | null | undefined) => (v == null ? 0 : Number(v));
const numOrNull = (v: string | number | null | undefined) => (v == null ? null : Number(v));

/** The bounds of a preset range, ending at the end of the current day, week or month. */
export async function periodFor(range: RangeKey): Promise<Period> {
  const { bucket, back } = ranges[range];
  const { rows } = await pool.query<{ from: Date; to: Date; previous_from: Date }>(
    `WITH b AS (
       SELECT date_trunc($1::text, now() AT TIME ZONE $3) - $2::interval AS s,
              date_trunc($1::text, now() AT TIME ZONE $3) + ('1 ' || $1::text)::interval AS e
     )
     SELECT s AT TIME ZONE $3 AS from, e AT TIME ZONE $3 AS to,
            (s - (e - s)) AT TIME ZONE $3 AS previous_from
     FROM b`,
    [bucket, back, BUSINESS_TZ],
  );
  const r = rows[0]!;
  return {
    range,
    bucket,
    from: r.from.toISOString(),
    to: r.to.toISOString(),
    previousFrom: r.previous_from.toISOString(),
  };
}

/**
 * Revenue collected and jobs completed per bucket, with empty buckets as zeros.
 * With `technicianId`, only that technician's jobs (and their invoices).
 */
async function series(p: Period, technicianId?: number): Promise<SeriesPoint[]> {
  const params: unknown[] = [p.from, p.to, p.bucket, BUSINESS_TZ];
  let mine = '';
  if (technicianId !== undefined) {
    params.push(technicianId);
    mine = 'AND j.assigned_to = $5';
  }
  const { rows } = await pool.query<{ start: string; cents: string; completed: string }>(
    `WITH buckets AS (
       SELECT generate_series(
         $1::timestamptz AT TIME ZONE $4,
         ($2::timestamptz AT TIME ZONE $4) - ('1 ' || $3::text)::interval,
         ('1 ' || $3::text)::interval) AS start
     ),
     paid AS (
       SELECT date_trunc($3::text, i.paid_at AT TIME ZONE $4) AS start, sum(i.amount_cents) AS cents
       FROM invoices i JOIN jobs j ON j.id = i.job_id
       WHERE i.status = 'paid' AND i.paid_at >= $1 AND i.paid_at < $2 ${mine}
       GROUP BY 1
     ),
     done AS (
       SELECT date_trunc($3::text, j.completed_at AT TIME ZONE $4) AS start, count(*) AS n
       FROM jobs j
       WHERE j.status = 'completed' AND j.completed_at >= $1 AND j.completed_at < $2 ${mine}
       GROUP BY 1
     )
     SELECT to_char(b.start, 'YYYY-MM-DD') AS start, paid.cents, done.n AS completed
     FROM buckets b
     LEFT JOIN paid ON paid.start = b.start
     LEFT JOIN done ON done.start = b.start
     ORDER BY b.start`,
    params,
  );
  return rows.map((r) => ({
    start: r.start,
    revenueCents: num(r.cents),
    jobsCompleted: num(r.completed),
  }));
}

/** Every trade, with jobs completed and revenue collected in the period. */
async function byService(p: Period, technicianId?: number) {
  const params: unknown[] = [p.from, p.to];
  let mine = '';
  if (technicianId !== undefined) {
    params.push(technicianId);
    mine = 'AND j.assigned_to = $3';
  }
  const { rows } = await pool.query<{ service_type: TradeKey; completed: string; cents: string }>(
    `SELECT j.service_type,
       count(DISTINCT j.id) FILTER (WHERE j.status = 'completed'
                          AND j.completed_at >= $1 AND j.completed_at < $2) AS completed,
       COALESCE(sum(i.amount_cents) FILTER (WHERE i.status = 'paid'
                          AND i.paid_at >= $1 AND i.paid_at < $2), 0) AS cents
     FROM jobs j LEFT JOIN invoices i ON i.job_id = j.id
     WHERE true ${mine}
     GROUP BY j.service_type`,
    params,
  );
  const found = new Map(rows.map((r) => [r.service_type, r]));
  return trades
    .map((t) => ({
      serviceType: t.key,
      name: t.name,
      jobsCompleted: num(found.get(t.key)?.completed),
      revenueCents: num(found.get(t.key)?.cents),
    }))
    .sort((a, b) => b.revenueCents - a.revenueCents || b.jobsCompleted - a.jobsCompleted);
}

/** The manager's overview: money, pipeline, jobs, people and upcoming renewals. */
export async function managerSummary(range: RangeKey) {
  const p = await periodFor(range);
  const window = [p.previousFrom, p.from, p.to];

  const [
    money,
    pipeline,
    jobs,
    requests,
    technicians,
    interactions,
    renewals,
    revSeries,
    services,
    quotes,
  ] = await Promise.all([
    pool.query(
      `SELECT
           COALESCE(sum(amount_cents) FILTER (WHERE status = 'paid' AND paid_at >= $2 AND paid_at < $3), 0) AS revenue,
           COALESCE(sum(amount_cents) FILTER (WHERE status = 'paid' AND paid_at >= $1 AND paid_at < $2), 0) AS previous_revenue,
           COALESCE(sum(amount_cents) FILTER (WHERE status = 'open'), 0) AS outstanding,
           count(*) FILTER (WHERE status = 'open') AS outstanding_count,
           count(*) FILTER (WHERE status = 'open' AND created_at < now() - interval '30 days') AS overdue_count
         FROM invoices`,
      window,
    ),
    pool.query(
      `SELECT
           count(*) FILTER (WHERE status = 'lead') AS leads,
           count(*) FILTER (WHERE status = 'opportunity') AS opportunities,
           count(*) FILTER (WHERE created_at >= $2 AND created_at < $3) AS new_leads,
           count(*) FILTER (WHERE created_at >= $1 AND created_at < $2) AS previous_new_leads,
           count(*) FILTER (WHERE status = 'converted' AND converted_at >= $2 AND converted_at < $3) AS won,
           count(*) FILTER (WHERE status = 'lost' AND lost_at >= $2 AND lost_at < $3) AS lost,
           avg(extract(epoch FROM converted_at - created_at) / 86400)
             FILTER (WHERE status = 'converted' AND converted_at >= $2 AND converted_at < $3) AS days_to_win
         FROM customers`,
      window,
    ),
    pool.query(
      `SELECT
           count(*) FILTER (WHERE status = 'completed' AND completed_at >= $2 AND completed_at < $3) AS completed,
           count(*) FILTER (WHERE status = 'completed' AND completed_at >= $1 AND completed_at < $2) AS previous_completed,
           count(*) FILTER (WHERE status = 'cancelled' AND scheduled_at >= $2 AND scheduled_at < $3) AS cancelled,
           count(*) FILTER (WHERE status IN ('completed', 'cancelled')
                              AND scheduled_at >= $2 AND scheduled_at < $3) AS closed,
           count(*) FILTER (WHERE status = 'scheduled'
                              AND scheduled_at >= now() AND scheduled_at < now() + interval '7 days') AS next_week,
           count(*) FILTER (WHERE status = 'in_progress') AS in_progress,
           avg(extract(epoch FROM completed_at - started_at) / 3600)
             FILTER (WHERE completed_at >= $2 AND completed_at < $3 AND started_at IS NOT NULL) AS avg_hours
         FROM jobs`,
      window,
    ),
    pool.query(
      `SELECT
           count(*) FILTER (WHERE status = 'open') AS open,
           count(*) FILTER (WHERE created_at >= $1 AND created_at < $2) AS received
         FROM service_requests`,
      [p.from, p.to],
    ),
    pool.query(
      `SELECT u.id, u.name,
           count(DISTINCT j.id) FILTER (WHERE j.status = 'completed'
                                 AND j.completed_at >= $1 AND j.completed_at < $2) AS completed,
           count(DISTINCT j.id) FILTER (WHERE j.status = 'scheduled' AND j.scheduled_at >= now()
                                 AND j.scheduled_at < now() + interval '7 days') AS upcoming,
           COALESCE(sum(i.amount_cents) FILTER (WHERE i.status = 'paid'
                                 AND i.paid_at >= $1 AND i.paid_at < $2), 0) AS revenue
         FROM users u
         LEFT JOIN jobs j ON j.assigned_to = u.id
         LEFT JOIN invoices i ON i.job_id = j.id
         WHERE u.role = 'technician'
         GROUP BY u.id, u.name, u.deactivated_at
         -- Removed technicians still count for the work they did in the period.
         HAVING u.deactivated_at IS NULL
             OR count(j.id) FILTER (WHERE j.status = 'completed'
                                     AND j.completed_at >= $1 AND j.completed_at < $2) > 0
         ORDER BY revenue DESC, completed DESC, lower(u.name)`,
      [p.from, p.to],
    ),
    pool.query(
      `SELECT type, count(*) AS n FROM interaction_log
         WHERE created_at >= $1 AND created_at < $2 GROUP BY type ORDER BY n DESC`,
      [p.from, p.to],
    ),
    pool.query(
      `SELECT id, name, to_char(end_date, 'YYYY-MM-DD') AS end_date,
                end_date - (now() AT TIME ZONE $1)::date AS days_left
         FROM accounts
         WHERE status <> 'expired' AND end_date >= (now() AT TIME ZONE $1)::date
           AND end_date < (now() AT TIME ZONE $1)::date + 90
         ORDER BY end_date, lower(name) LIMIT 8`,
      [BUSINESS_TZ],
    ),
    series(p),
    byService(p),
    pool.query(
      `SELECT
         count(*) FILTER (WHERE status = 'sent') AS open,
         COALESCE(sum(total_cents) FILTER (WHERE status = 'sent'), 0) AS open_cents,
         count(*) FILTER (WHERE status = 'accepted' AND decided_at >= $1 AND decided_at < $2) AS accepted,
         COALESCE(sum(total_cents) FILTER (WHERE status = 'accepted'
                                            AND decided_at >= $1 AND decided_at < $2), 0) AS accepted_cents,
         count(*) FILTER (WHERE status = 'declined' AND decided_at >= $1 AND decided_at < $2) AS declined
       FROM quotes`,
      [p.from, p.to],
    ),
  ]);

  const m = money.rows[0];
  const pl = pipeline.rows[0];
  const jb = jobs.rows[0];
  const rq = requests.rows[0];
  const qt = quotes.rows[0];
  const quotesDecided = num(qt.accepted) + num(qt.declined);
  const won = num(pl.won);
  const lost = num(pl.lost);
  const closed = num(jb.closed);
  const round1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

  return {
    period: p,
    revenue: {
      collectedCents: num(m.revenue),
      previousCents: num(m.previous_revenue),
      outstandingCents: num(m.outstanding),
      outstandingCount: num(m.outstanding_count),
      overdueCount: num(m.overdue_count),
    },
    pipeline: {
      leads: num(pl.leads),
      opportunities: num(pl.opportunities),
      newLeads: num(pl.new_leads),
      previousNewLeads: num(pl.previous_new_leads),
      won,
      lost,
      /** Won / (won + lost) in the period; null with nothing closed. */
      winRate: won + lost ? won / (won + lost) : null,
      avgDaysToWin: round1(numOrNull(pl.days_to_win)),
    },
    jobs: {
      completed: num(jb.completed),
      previousCompleted: num(jb.previous_completed),
      cancelled: num(jb.cancelled),
      /** Cancelled / (completed + cancelled), by scheduled date; null with none. */
      cancellationRate: closed ? num(jb.cancelled) / closed : null,
      nextSevenDays: num(jb.next_week),
      inProgress: num(jb.in_progress),
      avgHours: round1(numOrNull(jb.avg_hours)),
    },
    requests: { open: num(rq.open), received: num(rq.received) },
    quotes: {
      /** Sent and waiting for an answer, right now: the pipeline's value. */
      openCount: num(qt.open),
      openCents: num(qt.open_cents),
      accepted: num(qt.accepted),
      acceptedCents: num(qt.accepted_cents),
      declined: num(qt.declined),
      /** Accepted / (accepted + declined) in the period; null with none decided. */
      acceptRate: quotesDecided ? num(qt.accepted) / quotesDecided : null,
    },
    series: revSeries,
    services,
    technicians: technicians.rows.map((r) => ({
      id: Number(r.id),
      name: r.name as string,
      completed: num(r.completed),
      upcoming: num(r.upcoming),
      revenueCents: num(r.revenue),
    })),
    interactions: interactions.rows.map((r) => ({ type: r.type as string, count: num(r.n) })),
    renewals: renewals.rows.map((r) => ({
      accountId: Number(r.id),
      name: r.name as string,
      endDate: r.end_date as string,
      daysLeft: num(r.days_left),
    })),
  };
}

/** A technician's own numbers and their next few visits. */
export async function technicianSummary(technicianId: number, range: RangeKey) {
  const p = await periodFor(range);
  const [totals, next, perBucket, services] = await Promise.all([
    pool.query(
      `SELECT
         count(*) FILTER (WHERE status = 'completed' AND completed_at >= $2 AND completed_at < $3) AS completed,
         count(*) FILTER (WHERE status = 'completed' AND completed_at >= $1 AND completed_at < $2) AS previous_completed,
         count(*) FILTER (WHERE status = 'scheduled' AND scheduled_at >= now()
                            AND scheduled_at < now() + interval '7 days') AS next_week,
         count(*) FILTER (WHERE status = 'in_progress') AS in_progress,
         avg(extract(epoch FROM completed_at - started_at) / 3600)
           FILTER (WHERE completed_at >= $2 AND completed_at < $3 AND started_at IS NOT NULL) AS avg_hours
       FROM jobs WHERE assigned_to = $4`,
      [p.previousFrom, p.from, p.to, technicianId],
    ),
    pool.query(
      `SELECT j.id, j.service_type, j.scheduled_at, j.status, a.name AS account_name, a.city
       FROM jobs j JOIN accounts a ON a.id = j.account_id
       WHERE j.assigned_to = $1 AND j.status IN ('scheduled', 'in_progress')
         AND j.scheduled_at >= date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2
       ORDER BY j.scheduled_at, j.id LIMIT 6`,
      [technicianId, BUSINESS_TZ],
    ),
    series(p, technicianId),
    byService(p, technicianId),
  ]);
  const t = totals.rows[0];
  const avg = numOrNull(t.avg_hours);
  return {
    period: p,
    jobs: {
      completed: num(t.completed),
      previousCompleted: num(t.previous_completed),
      nextSevenDays: num(t.next_week),
      inProgress: num(t.in_progress),
      avgHours: avg === null ? null : Math.round(avg * 10) / 10,
    },
    series: perBucket,
    services: services.filter((s) => s.jobsCompleted > 0),
    upcoming: next.rows.map((r) => ({
      id: Number(r.id),
      serviceType: r.service_type as TradeKey,
      scheduledAt: (r.scheduled_at as Date).toISOString(),
      status: r.status as 'scheduled' | 'in_progress',
      accountName: r.account_name as string,
      city: r.city as string | null,
    })),
  };
}

/** A customer's spend and visits across their accounts: all-time, plus the last 12 months. */
export async function customerHistory(accountIds: number[]) {
  if (accountIds.length === 0) return null;
  const [totals, months, services] = await Promise.all([
    pool.query(
      `SELECT
         COALESCE(sum(i.amount_cents) FILTER (WHERE i.status = 'paid'), 0) AS paid,
         COALESCE(sum(i.amount_cents) FILTER (WHERE i.status = 'open'), 0) AS owed,
         (SELECT count(*) FROM jobs WHERE account_id = ANY($1) AND status = 'completed') AS visits,
         (SELECT min(scheduled_at) FROM jobs WHERE account_id = ANY($1) AND status = 'completed') AS first_visit
       FROM invoices i JOIN jobs j ON j.id = i.job_id
       WHERE j.account_id = ANY($1)`,
      [accountIds],
    ),
    pool.query(
      `WITH buckets AS (
         SELECT generate_series(date_trunc('month', now() AT TIME ZONE $2) - interval '11 months',
                                date_trunc('month', now() AT TIME ZONE $2), interval '1 month') AS start
       )
       SELECT to_char(b.start, 'YYYY-MM-DD') AS start, COALESCE(sum(i.amount_cents), 0) AS cents
       FROM buckets b
       LEFT JOIN invoices i ON i.status = 'paid'
         AND date_trunc('month', i.paid_at AT TIME ZONE $2) = b.start
         AND i.job_id IN (SELECT id FROM jobs WHERE account_id = ANY($1))
       GROUP BY b.start ORDER BY b.start`,
      [accountIds, BUSINESS_TZ],
    ),
    pool.query(
      `SELECT j.service_type, count(DISTINCT j.id) FILTER (WHERE j.status = 'completed') AS visits,
              COALESCE(sum(i.amount_cents) FILTER (WHERE i.status = 'paid'), 0) AS cents
       FROM jobs j LEFT JOIN invoices i ON i.job_id = j.id
       WHERE j.account_id = ANY($1)
       GROUP BY j.service_type`,
      [accountIds],
    ),
  ]);
  const t = totals.rows[0];
  return {
    paidCents: num(t.paid),
    owedCents: num(t.owed),
    visitsCompleted: num(t.visits),
    customerSince: t.first_visit ? (t.first_visit as Date).toISOString() : null,
    months: months.rows.map((r) => ({ start: r.start as string, paidCents: num(r.cents) })),
    services: services.rows
      .map((r) => ({
        serviceType: r.service_type as TradeKey,
        name: trades.find((x) => x.key === r.service_type)!.name,
        visits: num(r.visits),
        paidCents: num(r.cents),
      }))
      .filter((s) => s.visits > 0 || s.paidCents > 0)
      .sort((a, b) => b.paidCents - a.paidCents),
  };
}
