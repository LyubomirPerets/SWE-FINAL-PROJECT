import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();
const PASSWORD = 'supersecret1';

let accountId: number;

async function addUser(email: string, role: string, name = role): Promise<number> {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, email_verified_at)
     VALUES ($1, $2, $3, $4, now()) RETURNING id`,
    [email, hash, name, role],
  );
  return Number(rows[0].id);
}

async function login(email: string) {
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(
    200,
  );
  return agent;
}

/** A job (with its timestamps set directly) and, optionally, an invoice for it. */
async function addJob(opts: {
  status?: string;
  serviceType?: string;
  scheduledAt?: string;
  completedAgo?: string;
  hours?: number;
  assignedTo?: number | null;
  invoice?: { cents: number; status: 'open' | 'paid' | 'void'; paidAgo?: string };
}) {
  const { rows } = await pool.query(
    `INSERT INTO jobs (account_id, service_type, scheduled_at, status, assigned_to,
                       completed_at, started_at)
     VALUES ($1, $2, COALESCE($3::timestamptz, now() - interval '3 days'), $4, $5,
             now() - $6::interval, now() - $6::interval - make_interval(hours => $7))
     RETURNING id`,
    [
      accountId,
      opts.serviceType ?? 'hvac',
      opts.scheduledAt ?? null,
      opts.status ?? 'completed',
      opts.assignedTo ?? null,
      opts.completedAgo ?? null,
      opts.hours ?? 0,
    ],
  );
  const jobId = Number(rows[0].id);
  if (opts.invoice) {
    await pool.query(
      `INSERT INTO invoices (job_id, amount_cents, description, status, paid_at)
       VALUES ($1, $2, 'Work', $3, now() - $4::interval)`,
      [jobId, opts.invoice.cents, opts.invoice.status, opts.invoice.paidAgo ?? null],
    );
  }
  return jobId;
}

beforeEach(async () => {
  await pool.query(
    'TRUNCATE users, accounts, customers, interaction_log, "session" RESTART IDENTITY CASCADE',
  );
  const { rows } = await pool.query(
    `INSERT INTO accounts (name, city, status, end_date)
     VALUES ('Jane Doe', 'Springfield', 'new', (now() AT TIME ZONE 'America/New_York')::date + 20) RETURNING id`,
  );
  accountId = Number(rows[0].id);
  await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, email_address)
     VALUES ($1, 'Jane', 'Doe', 'jane@example.com')`,
    [accountId],
  );
});

afterAll(async () => {
  await closePool();
});

describe('manager summary', () => {
  it('is for managers only, and only takes the preset ranges', async () => {
    expect((await request(app).get('/api/metrics/summary')).status).toBe(401);
    for (const role of ['associate', 'technician', 'customer'] as const) {
      const agent = await loginAs(app, role);
      expect((await agent.get('/api/metrics/summary')).status, role).toBe(403);
    }
    const manager = await loginAs(app, 'manager');
    expect((await manager.get('/api/metrics/summary?range=2y')).status).toBe(400);
    for (const range of ['7d', '30d', '90d', '12m']) {
      const res = await manager.get(`/api/metrics/summary?range=${range}`);
      expect(res.status, range).toBe(200);
      expect(res.body.period.range).toBe(range);
    }
  });

  it('cuts each range into day, week or month buckets', async () => {
    const manager = await loginAs(app, 'manager');
    const sizes = { '7d': 7, '30d': 30, '90d': 13, '12m': 12 };
    for (const [range, n] of Object.entries(sizes)) {
      const { body } = await manager.get(`/api/metrics/summary?range=${range}`);
      expect(body.series, range).toHaveLength(n);
    }
  });

  it('adds up revenue, outstanding money, jobs and the pipeline for the period', async () => {
    const tech = await addUser('tech@example.com', 'technician', 'Taylor');
    await addJob({
      assignedTo: tech,
      completedAgo: '2 days',
      hours: 2,
      invoice: { cents: 30000, status: 'paid', paidAgo: '1 day' },
    });
    await addJob({
      serviceType: 'plumbing',
      completedAgo: '3 days',
      hours: 4,
      invoice: { cents: 12000, status: 'open' },
    });
    // Last period, and voided: neither counts as this period's revenue.
    await addJob({
      scheduledAt: new Date(Date.now() - 41 * 86400000).toISOString(),
      completedAgo: '40 days',
      invoice: { cents: 5000, status: 'paid', paidAgo: '40 days' },
    });
    await addJob({ completedAgo: '1 day', invoice: { cents: 9900, status: 'void' } });
    await addJob({
      status: 'cancelled',
      scheduledAt: new Date(Date.now() - 86400000).toISOString(),
    });
    await addJob({
      status: 'scheduled',
      scheduledAt: new Date(Date.now() + 2 * 86400000).toISOString(),
      assignedTo: tech,
    });

    await pool.query(
      `INSERT INTO customers (first_name, last_name, phone, status, converted_at, lost_at, created_at)
       VALUES ('A', 'Lead', '1', 'lead', NULL, NULL, now()),
              ('B', 'Opp', '1', 'opportunity', NULL, NULL, now()),
              ('C', 'Won', '1', 'converted', now() - interval '1 day', NULL, now() - interval '11 days'),
              ('D', 'Lost', '1', 'lost', NULL, now(), now() - interval '50 days')`,
    );
    await pool.query(
      `INSERT INTO interaction_log (contact_id, type) SELECT id, 'call' FROM contacts`,
    );

    const manager = await loginAs(app, 'manager');
    const { body } = await manager.get('/api/metrics/summary?range=30d');

    expect(body.revenue).toEqual({
      collectedCents: 30000,
      previousCents: 5000,
      outstandingCents: 12000,
      outstandingCount: 1,
      overdueCount: 0,
    });
    expect(body.jobs).toMatchObject({
      completed: 3,
      cancelled: 1,
      nextSevenDays: 1,
      avgHours: 2,
    });
    expect(body.jobs.cancellationRate).toBeCloseTo(1 / 4);
    expect(body.pipeline).toMatchObject({
      leads: 1,
      opportunities: 1,
      newLeads: 3,
      won: 1,
      lost: 1,
      winRate: 0.5,
      avgDaysToWin: 10,
    });
    expect(
      body.series.reduce((n: number, b: { revenueCents: number }) => n + b.revenueCents, 0),
    ).toBe(30000);
    expect(body.services[0]).toMatchObject({
      serviceType: 'hvac',
      revenueCents: 30000,
      jobsCompleted: 2,
    });
    expect(body.services).toHaveLength(8);
    expect(body.technicians).toEqual([
      { id: tech, name: 'Taylor', completed: 1, upcoming: 1, revenueCents: 30000 },
    ]);
    expect(body.interactions).toEqual([{ type: 'call', count: 1 }]);
    expect(body.renewals).toEqual([
      expect.objectContaining({ accountId, name: 'Jane Doe', daysLeft: 20 }),
    ]);
  });

  it('has no win or cancellation rate when nothing has closed', async () => {
    const manager = await loginAs(app, 'manager');
    const { body } = await manager.get('/api/metrics/summary');
    expect(body.pipeline.winRate).toBeNull();
    expect(body.jobs.cancellationRate).toBeNull();
    expect(body.jobs.avgHours).toBeNull();
  });
});

describe('technician view', () => {
  it('shows a technician only their own jobs', async () => {
    const me = await addUser('me@example.com', 'technician');
    const other = await addUser('other@example.com', 'technician');
    await addJob({ assignedTo: me, completedAgo: '1 day', hours: 3 });
    await addJob({ assignedTo: other, completedAgo: '1 day' });
    await addJob({
      status: 'scheduled',
      scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      assignedTo: me,
    });
    await addJob({
      status: 'scheduled',
      scheduledAt: new Date(Date.now() + 86400000).toISOString(),
      assignedTo: other,
    });

    const agent = await login('me@example.com');
    const res = await agent.get('/api/metrics/mine?range=7d');
    expect(res.status).toBe(200);
    expect(res.body.jobs).toMatchObject({ completed: 1, nextSevenDays: 1, avgHours: 3 });
    expect(res.body.upcoming).toHaveLength(1);
    expect(res.body.upcoming[0]).toMatchObject({ accountName: 'Jane Doe', city: 'Springfield' });
    expect(res.body.series).toHaveLength(7);

    const manager = await loginAs(app, 'manager');
    expect((await manager.get('/api/metrics/mine')).status).toBe(403);
  });
});

describe('customer history in the portal', () => {
  it('sums what the customer has paid and owes, by month and by service', async () => {
    await addJob({
      completedAgo: '1 day',
      invoice: { cents: 20000, status: 'paid', paidAgo: '1 day' },
    });
    await addJob({
      serviceType: 'lawn',
      completedAgo: '2 days',
      invoice: { cents: 4500, status: 'open' },
    });
    await addUser('jane@example.com', 'customer');
    const agent = await login('jane@example.com');
    const { body } = await agent.get('/api/portal');
    expect(body.history).toMatchObject({ paidCents: 20000, owedCents: 4500, visitsCompleted: 2 });
    expect(body.history.months).toHaveLength(12);
    expect(body.history.months.at(-1).paidCents + body.history.months.at(-2).paidCents).toBe(20000);
    expect(body.history.services.map((s: { serviceType: string }) => s.serviceType)).toEqual([
      'hvac',
      'lawn',
    ]);
  });

  it('is null for a customer with no account', async () => {
    await addUser('nobody@example.com', 'customer');
    const agent = await login('nobody@example.com');
    expect((await agent.get('/api/portal')).body.history).toBeNull();
  });
});

describe('status timestamps', () => {
  it('stamps when a job starts and finishes, and clears them if it goes back', async () => {
    const office = await loginAs(app, 'associate');
    const { body } = await office
      .post('/api/jobs')
      .send({ accountId, serviceType: 'hvac', scheduledAt: '2026-11-03T09:00:00Z' });
    const id = body.job.id;
    expect(body.job).toMatchObject({ startedAt: null, completedAt: null });

    const started = (await office.patch(`/api/jobs/${id}`).send({ status: 'in_progress' })).body
      .job;
    expect(started.startedAt).not.toBeNull();
    expect(started.completedAt).toBeNull();

    const done = (await office.patch(`/api/jobs/${id}`).send({ status: 'completed' })).body.job;
    expect(done.startedAt).toBe(started.startedAt);
    expect(done.completedAt).not.toBeNull();

    const back = (await office.patch(`/api/jobs/${id}`).send({ status: 'scheduled' })).body.job;
    expect(back).toMatchObject({ startedAt: null, completedAt: null });
  });

  it('lets staff mark a customer lost, and reopen them', async () => {
    const office = await loginAs(app, 'associate');
    const { body } = await office
      .post('/api/customers')
      .send({ firstName: 'Rae', lastName: 'Kim', phone: '555-0100' });
    const id = body.customer.id;
    expect(body.customer.lostAt).toBeNull();

    const lost = (await office.patch(`/api/customers/${id}`).send({ status: 'lost' })).body
      .customer;
    expect(lost).toMatchObject({ status: 'lost' });
    expect(lost.lostAt).not.toBeNull();

    const reopened = (await office.patch(`/api/customers/${id}`).send({ status: 'lead' })).body
      .customer;
    expect(reopened).toMatchObject({ status: 'lead', lostAt: null });

    const created = await office
      .post('/api/customers')
      .send({ firstName: 'Lo', lastName: 'St', phone: '555-0101', status: 'lost' });
    expect(created.body.customer.lostAt).not.toBeNull();
  });
});
