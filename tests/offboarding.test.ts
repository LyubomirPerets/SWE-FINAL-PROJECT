import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { outbox } from '../src/lib/mailer.js';

const app = createApp();
const PASSWORD = 'supersecret1';

async function addUser(name: string, role: string) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const email = `${name.toLowerCase()}@example.com`;
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, email_verified_at)
     VALUES ($1, $2, $3, $4, now()) RETURNING id`,
    [email, hash, name, role],
  );
  return { id: Number(rows[0].id), email };
}

async function login(email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password: PASSWORD });
  return { agent, status: res.status };
}

let manager: Awaited<ReturnType<typeof login>>['agent'];
let managerId: number;

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, "session" RESTART IDENTITY CASCADE');
  outbox.length = 0;
  const m = await addUser('Morgan', 'manager');
  managerId = m.id;
  manager = (await login(m.email)).agent;
});

afterAll(async () => {
  await closePool();
});

async function jobFor(technicianId: number, scheduledAt: string, status = 'scheduled') {
  const { rows: a } = await pool.query(`INSERT INTO accounts (name) VALUES ('Acme') RETURNING id`);
  const { rows } = await pool.query(
    `INSERT INTO jobs (account_id, service_type, scheduled_at, assigned_to, status)
     VALUES ($1, 'hvac', $2, $3, $4) RETURNING id`,
    [a[0].id, scheduledAt, technicianId, status],
  );
  return Number(rows[0].id);
}

describe('removing a team member', () => {
  it('signs them out, blocks sign-in and resets, and frees their upcoming visits', async () => {
    const tech = await addUser('Taylor', 'technician');
    const { agent: techAgent } = await login(tech.email);
    expect((await techAgent.get('/api/auth/me')).status).toBe(200);
    const future = await jobFor(tech.id, new Date(Date.now() + 3 * 86_400_000).toISOString());
    const past = await jobFor(tech.id, '2026-01-05T15:00:00Z', 'completed');

    const res = await manager.post(`/api/users/${tech.id}/deactivate`);
    expect(res.status).toBe(200);
    expect(res.body.unassigned).toBe(1);
    expect(res.body.user.deactivatedAt).not.toBeNull();

    // Their open session is gone, and they can't come back in.
    expect((await techAgent.get('/api/auth/me')).status).toBe(401);
    expect((await login(tech.email)).status).toBe(401);
    await request(app).post('/api/auth/forgot-password').send({ email: tech.email });
    expect(outbox).toHaveLength(0);

    // Upcoming work is unassigned; finished work keeps their name.
    const jobs = await pool.query('SELECT id, assigned_to FROM jobs ORDER BY id');
    expect(jobs.rows.find((j) => Number(j.id) === future).assigned_to).toBeNull();
    expect(Number(jobs.rows.find((j) => Number(j.id) === past).assigned_to)).toBe(tech.id);

    // Not offered as a technician any more, and can't be picked for a new visit.
    const techs = (await manager.get('/api/jobs/technicians')).body.technicians;
    expect(techs).toEqual([]);
    const accountId = Number((await pool.query('SELECT id FROM accounts LIMIT 1')).rows[0].id);
    const pick = await manager.post('/api/jobs').send({
      accountId,
      serviceType: 'hvac',
      scheduledAt: '2026-12-20T15:00:00Z',
      assignedTo: tech.id,
    });
    expect(pick.status).toBe(400);
    // …but an old visit that already has them can still be edited.
    expect(
      (await manager.patch(`/api/jobs/${past}`).send({ notes: 'Warranty', assignedTo: tech.id }))
        .status,
    ).toBe(200);
  });

  it('can be undone, and deleting for good is only for people with no work', async () => {
    const tech = await addUser('Taylor', 'technician');
    const typo = await addUser('Tylor', 'associate');
    await jobFor(tech.id, '2026-01-05T15:00:00Z', 'completed');

    // Delete needs them removed first.
    expect((await manager.delete(`/api/users/${typo.id}`)).status).toBe(409);
    await manager.post(`/api/users/${tech.id}/deactivate`);
    await manager.post(`/api/users/${typo.id}/deactivate`);

    const { users } = (await manager.get('/api/users')).body;
    const flags = Object.fromEntries(
      users.map((u: { name: string; deletable: boolean }) => [u.name, u.deletable]),
    );
    expect(flags).toEqual({ Morgan: false, Taylor: false, Tylor: true });

    const refused = await manager.delete(`/api/users/${tech.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('has work in the CRM');
    expect((await manager.delete(`/api/users/${typo.id}`)).status).toBe(204);

    const back = await manager.post(`/api/users/${tech.id}/reactivate`);
    expect(back.body.user.deactivatedAt).toBeNull();
    expect((await login(tech.email)).status).toBe(200);
    expect((await manager.post(`/api/users/${tech.id}/reactivate`)).status).toBe(409);
  });

  it('won’t remove yourself or a manager, and is for managers only', async () => {
    const other = await addUser('Sam', 'manager');
    const assoc = await addUser('Avery', 'associate');
    expect((await manager.post(`/api/users/${managerId}/deactivate`)).status).toBe(409);
    expect((await manager.post(`/api/users/${other.id}/deactivate`)).status).toBe(409);
    expect((await manager.post('/api/users/999/deactivate')).status).toBe(404);
    const { agent } = await login(assoc.email);
    expect((await agent.post(`/api/users/${other.id}/deactivate`)).status).toBe(403);
  });

  it('tells a manager re-inviting a removed person to restore them instead', async () => {
    const tech = await addUser('Taylor', 'technician');
    await manager.post(`/api/users/${tech.id}/deactivate`);
    const res = await manager
      .post('/api/users')
      .send({ name: 'Taylor', email: tech.email, role: 'technician' });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe(
      'Taylor was removed from the team. Restore them from the list instead.',
    );
  });
});
