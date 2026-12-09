import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { extendAllSeries } from '../src/modules/jobs/series.service.js';
import { loginAs } from './helpers.js';

const app = createApp();
let accountId: number;

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, "session" RESTART IDENTITY CASCADE');
  const { rows } = await pool.query(`INSERT INTO accounts (name) VALUES ('Acme') RETURNING id`);
  accountId = Number(rows[0].id);
});

afterAll(async () => {
  await closePool();
});

async function visits(seriesId: number) {
  const { rows } = await pool.query(
    `SELECT id, scheduled_at, assigned_to, notes, status, series_index FROM jobs
      WHERE series_id = $1 ORDER BY scheduled_at`,
    [seriesId],
  );
  return rows.map((r) => ({ ...r, id: Number(r.id), at: (r.scheduled_at as Date).toISOString() }));
}

async function start(
  office: Awaited<ReturnType<typeof loginAs>>,
  scheduledAt: string,
  repeat: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  const res = await office
    .post('/api/jobs')
    .send({ accountId, serviceType: 'lawn', scheduledAt, repeat, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { job: { id: number; series: { id: number } }; booked: number };
}

describe('repeating visits', () => {
  it('books ~60 days of weekly visits that keep 9:00 across daylight saving', async () => {
    const office = await loginAs(app, 'associate');
    // Tuesday Mar 2 2027, 9:00 Eastern (EST). Clocks change on Mar 14.
    const { job, booked } = await start(office, '2027-03-02T14:00:00Z', { frequency: 'weekly' });
    expect(job.series).toMatchObject({ frequency: 'weekly', endsOn: null, stopped: false });
    expect(booked).toBe(9);
    const at = (await visits(job.series.id)).map((v) => v.at);
    expect(at.slice(0, 3)).toEqual([
      '2027-03-02T14:00:00.000Z',
      '2027-03-09T14:00:00.000Z',
      '2027-03-16T13:00:00.000Z', // 9:00 EDT
    ]);
  });

  it('puts monthly visits on the last day of short months, without drifting', async () => {
    const office = await loginAs(app, 'associate');
    const { job } = await start(office, '2027-01-31T15:00:00Z', { frequency: 'monthly' });
    expect((await visits(job.series.id)).map((v) => v.at)).toEqual([
      '2027-01-31T15:00:00.000Z',
      '2027-02-28T15:00:00.000Z',
      '2027-03-31T14:00:00.000Z',
    ]);
  });

  it('stops at the end date, and refuses one before the first visit', async () => {
    const office = await loginAs(app, 'associate');
    const { job } = await start(office, '2027-03-02T14:00:00Z', {
      frequency: 'biweekly',
      endsOn: '2027-03-30',
    });
    expect(await visits(job.series.id)).toHaveLength(3); // Mar 2, 16, 30
    const bad = await office.post('/api/jobs').send({
      accountId,
      serviceType: 'lawn',
      scheduledAt: '2027-03-02T14:00:00Z',
      repeat: { frequency: 'weekly', endsOn: '2027-03-01' },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.details.endsOn).toEqual(['The end date is before the first visit.']);
  });

  it('never re-books a visit someone deleted', async () => {
    const office = await loginAs(app, 'associate');
    const { job } = await start(office, '2027-03-02T14:00:00Z', { frequency: 'weekly' });
    const before = await visits(job.series.id);
    await office.delete(`/api/jobs/${before[3]!.id}`);
    await extendAllSeries();
    expect(await visits(job.series.id)).toHaveLength(before.length - 1);
  });

  it('changes every upcoming visit at once, leaving ones already done', async () => {
    const office = await loginAs(app, 'manager');
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ('sam@example.com', 'x', 'Sam', 'technician') RETURNING id`,
    );
    const sam = Number(rows[0].id);
    const { job } = await start(office, '2027-03-02T14:00:00Z', { frequency: 'weekly' });
    const all = await visits(job.series.id);
    await office.patch(`/api/jobs/${all[1]!.id}`).send({ status: 'completed' });

    const res = await office
      .patch(`/api/jobs/series/${job.series.id}`)
      .send({ assignedTo: sam, notes: 'Back gate', endsOn: '2027-03-23' });
    expect(res.body).toEqual({ updated: 3, removed: 5, added: 0 });
    const after = await visits(job.series.id);
    expect(after.map((v) => [v.status, v.assigned_to && Number(v.assigned_to), v.notes])).toEqual([
      ['scheduled', sam, 'Back gate'],
      ['completed', null, null],
      ['scheduled', sam, 'Back gate'],
      ['scheduled', sam, 'Back gate'],
    ]);

    // Opening the end date back up books more.
    const reopened = await office.patch(`/api/jobs/series/${job.series.id}`).send({ endsOn: null });
    expect(reopened.body.added).toBe(5);
  });

  it('stopping removes upcoming visits and books no more', async () => {
    const office = await loginAs(app, 'associate');
    const { job } = await start(office, '2027-03-02T14:00:00Z', { frequency: 'weekly' });
    const all = await visits(job.series.id);
    await office.patch(`/api/jobs/${all[0]!.id}`).send({ status: 'in_progress' });
    const res = await office.post(`/api/jobs/series/${job.series.id}/stop`);
    expect(res.body).toEqual({ removed: all.length - 1 });
    await extendAllSeries();
    const left = await visits(job.series.id);
    expect(left).toHaveLength(1);
    expect((await office.get(`/api/jobs/${left[0]!.id}`)).body.job.series.stopped).toBe(true);
    expect(
      (await office.patch(`/api/jobs/series/${job.series.id}`).send({ notes: 'x' })).status,
    ).toBe(409);
  });

  it('is for the office, and checks the account and technician', async () => {
    const tech = await loginAs(app, 'technician');
    expect((await tech.post('/api/jobs/series/1/stop')).status).toBe(403);
    const office = await loginAs(app, 'associate');
    const missing = await office.post('/api/jobs').send({
      accountId: 999,
      serviceType: 'lawn',
      scheduledAt: '2027-03-02T14:00:00Z',
      repeat: { frequency: 'weekly' },
    });
    expect(missing.status).toBe(400);
    expect(missing.body.details).toHaveProperty('accountId');
    const badTech = await office.post('/api/jobs').send({
      accountId,
      serviceType: 'lawn',
      scheduledAt: '2027-03-02T14:00:00Z',
      assignedTo: 999,
      repeat: { frequency: 'weekly' },
    });
    expect(badTech.status).toBe(400);
    expect(await pool.query('SELECT 1 FROM job_series')).toHaveProperty('rowCount', 0);
  });
});
