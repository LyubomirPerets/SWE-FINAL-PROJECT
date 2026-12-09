import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();
const PASSWORD = 'supersecret1';

let accountId: number;

async function addUser(name: string, role: string): Promise<number> {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id`,
    [`${name.toLowerCase().replace(/\W/g, '')}@example.com`, hash, name, role],
  );
  return Number(rows[0].id);
}

/** A technician with a known email, logged in, and their user id. */
async function technician(name: string) {
  const id = await addUser(name, 'technician');
  const agent = request.agent(app);
  const email = `${name.toLowerCase().replace(/\W/g, '')}@example.com`;
  expect((await agent.post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(
    200,
  );
  return { id, agent };
}

const job = (overrides: Record<string, unknown> = {}) => ({
  accountId,
  serviceType: 'garage_door',
  scheduledAt: '2026-11-03T09:00:00-06:00',
  ...overrides,
});

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, "session" RESTART IDENTITY CASCADE');
  const { rows } = await pool.query(
    `INSERT INTO accounts (name, address_1, city, state, zipcode)
     VALUES ('Jane Doe', '14 Maple Ave', 'Springfield', 'IL', '62701') RETURNING id`,
  );
  accountId = Number(rows[0].id);
});

afterAll(async () => {
  await closePool();
});

describe('jobs', () => {
  it('requires a staff login', async () => {
    expect((await request(app).get('/api/jobs')).status).toBe(401);
    const customer = await loginAs(app, 'customer');
    expect((await customer.get('/api/jobs')).status).toBe(403);
  });

  it('lets office staff create a job, defaulting to scheduled and unassigned', async () => {
    const agent = await loginAs(app, 'manager');
    const res = await agent.post('/api/jobs').send(job({ notes: 'Broken spring' }));
    expect(res.status).toBe(201);
    expect(res.body.job).toMatchObject({
      accountId,
      accountName: 'Jane Doe',
      address: '14 Maple Ave, Springfield, IL 62701',
      serviceType: 'garage_door',
      scheduledAt: '2026-11-03T15:00:00.000Z',
      status: 'scheduled',
      assignedTo: null,
      technicianName: null,
      notes: 'Broken spring',
    });
    expect((await agent.get(`/api/jobs/${res.body.job.id}`)).body.job).toEqual(res.body.job);
  });

  it('rejects an unknown service type and a date without a timezone', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent
      .post('/api/jobs')
      .send(job({ serviceType: 'roofing', scheduledAt: '2026-11-03 09:00' }));
    expect(res.status).toBe(400);
    expect(res.body.details.serviceType).toBeDefined();
    expect(res.body.details.scheduledAt).toBeDefined();
  });

  it('rejects a missing account and assigning to someone who is not a technician', async () => {
    const agent = await loginAs(app, 'associate');
    const noAccount = await agent.post('/api/jobs').send(job({ accountId: 999 }));
    expect(noAccount.status).toBe(400);
    expect(noAccount.body.details.accountId).toEqual(['Account not found']);

    const associate = await addUser('Alex Associate', 'associate');
    const notTech = await agent.post('/api/jobs').send(job({ assignedTo: associate }));
    expect(notTech.status).toBe(400);
    expect(notTech.body.details.assignedTo).toEqual(['Choose a technician']);
  });

  it('lists jobs in schedule order and filters them', async () => {
    const agent = await loginAs(app, 'associate');
    const tech = await addUser('Taylor Tech', 'technician');
    await agent.post('/api/jobs').send(job({ scheduledAt: '2026-11-05T09:00:00Z' }));
    await agent
      .post('/api/jobs')
      .send(job({ scheduledAt: '2026-11-04T09:00:00Z', assignedTo: tech, status: 'completed' }));

    const all = await agent.get('/api/jobs');
    expect(all.body.jobs.map((j: { scheduledAt: string }) => j.scheduledAt)).toEqual([
      '2026-11-04T09:00:00.000Z',
      '2026-11-05T09:00:00.000Z',
    ]);
    expect(all.body.jobs[0].technicianName).toBe('Taylor Tech');

    const done = await agent.get('/api/jobs?status=completed');
    expect(done.body.jobs).toHaveLength(1);
    const later = await agent.get(
      `/api/jobs?from=${encodeURIComponent('2026-11-05T00:00:00Z')}&accountId=${accountId}`,
    );
    expect(later.body.jobs).toHaveLength(1);
    expect((await agent.get(`/api/jobs?assignedTo=${tech}`)).body.jobs).toHaveLength(1);
    expect((await agent.get('/api/jobs?status=done')).status).toBe(400);
  });

  it('lets office staff reschedule, reassign and unassign a job', async () => {
    const agent = await loginAs(app, 'associate');
    const tech = await addUser('Taylor Tech', 'technician');
    const { id } = (await agent.post('/api/jobs').send(job())).body.job;

    const moved = await agent
      .patch(`/api/jobs/${id}`)
      .send({ assignedTo: tech, scheduledAt: '2026-11-10T14:00:00Z' });
    expect(moved.status).toBe(200);
    expect(moved.body.job).toMatchObject({
      assignedTo: tech,
      technicianName: 'Taylor Tech',
      scheduledAt: '2026-11-10T14:00:00.000Z',
    });

    const cleared = await agent.patch(`/api/jobs/${id}`).send({ assignedTo: null, notes: '' });
    expect(cleared.body.job).toMatchObject({ assignedTo: null, notes: null });
    expect((await agent.patch('/api/jobs/999').send({ status: 'completed' })).status).toBe(404);
  });

  it('shows technicians only their own jobs', async () => {
    const office = await loginAs(app, 'manager');
    const me = await technician('Taylor Tech');
    const other = await addUser('Robin Tech', 'technician');
    const mine = (await office.post('/api/jobs').send(job({ assignedTo: me.id }))).body.job;
    const theirs = (await office.post('/api/jobs').send(job({ assignedTo: other }))).body.job;
    await office.post('/api/jobs').send(job());

    // Asking for someone else's jobs still returns only your own.
    const list = await me.agent.get(`/api/jobs?assignedTo=${other}`);
    expect(list.body.jobs.map((j: { id: number }) => j.id)).toEqual([mine.id]);
    expect((await me.agent.get(`/api/jobs/${mine.id}`)).status).toBe(200);
    expect((await me.agent.get(`/api/jobs/${theirs.id}`)).status).toBe(404);
  });

  it('lets technicians update only status and notes, on their own jobs', async () => {
    const office = await loginAs(app, 'manager');
    const me = await technician('Taylor Tech');
    const other = await addUser('Robin Tech', 'technician');
    const mine = (await office.post('/api/jobs').send(job({ assignedTo: me.id }))).body.job;
    const theirs = (await office.post('/api/jobs').send(job({ assignedTo: other }))).body.job;

    const ok = await me.agent
      .patch(`/api/jobs/${mine.id}`)
      .send({ status: 'completed', notes: 'New spring' });
    expect(ok.status).toBe(200);
    expect(ok.body.job).toMatchObject({ status: 'completed', notes: 'New spring' });

    expect((await me.agent.patch(`/api/jobs/${mine.id}`).send({ assignedTo: other })).status).toBe(
      400,
    );
    const notMine = await me.agent.patch(`/api/jobs/${theirs.id}`).send({ status: 'completed' });
    expect(notMine.status).toBe(404);
    expect((await office.get(`/api/jobs/${theirs.id}`)).body.job.status).toBe('scheduled');
  });

  it('blocks technicians from creating, deleting and listing technicians', async () => {
    const office = await loginAs(app, 'manager');
    const me = await technician('Taylor Tech');
    const mine = (await office.post('/api/jobs').send(job({ assignedTo: me.id }))).body.job;
    expect((await me.agent.post('/api/jobs').send(job())).status).toBe(403);
    expect((await me.agent.delete(`/api/jobs/${mine.id}`)).status).toBe(403);
    expect((await me.agent.get('/api/jobs/technicians')).status).toBe(403);
  });

  it('lists technicians for the job form', async () => {
    const agent = await loginAs(app, 'associate');
    await addUser('Robin Tech', 'technician');
    await addUser('Alex Associate', 'associate');
    const res = await agent.get('/api/jobs/technicians');
    expect(res.body.technicians).toEqual([{ id: expect.any(Number), name: 'Robin Tech' }]);
  });

  it('deletes a job, and deleting the account deletes its jobs', async () => {
    const agent = await loginAs(app, 'manager');
    const a = (await agent.post('/api/jobs').send(job())).body.job;
    const b = (await agent.post('/api/jobs').send(job())).body.job;
    expect((await agent.delete(`/api/jobs/${a.id}`)).status).toBe(204);
    expect((await agent.delete(`/api/jobs/${a.id}`)).status).toBe(404);

    await pool.query('DELETE FROM accounts WHERE id = $1', [accountId]);
    expect((await agent.get(`/api/jobs/${b.id}`)).status).toBe(404);
  });

  it('keeps a job but unassigns it when its technician is deleted', async () => {
    const agent = await loginAs(app, 'manager');
    const tech = await addUser('Taylor Tech', 'technician');
    const { id } = (await agent.post('/api/jobs').send(job({ assignedTo: tech }))).body.job;
    await pool.query('DELETE FROM users WHERE id = $1', [tech]);
    expect((await agent.get(`/api/jobs/${id}`)).body.job.assignedTo).toBeNull();
  });
});
