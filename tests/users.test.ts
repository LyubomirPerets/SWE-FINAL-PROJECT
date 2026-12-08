import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { outbox } from '../src/lib/mailer.js';
import { loginAs } from './helpers.js';

const app = createApp();

beforeEach(async () => {
  await pool.query('TRUNCATE users, "session" RESTART IDENTITY CASCADE');
  outbox.length = 0;
});

afterAll(async () => {
  await closePool();
});

async function signUp(email = 'casey@example.com') {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/signup')
    .send({ email, password: 'supersecret1', name: 'Casey Customer' });
  expect(res.status).toBe(201);
  return { agent, user: res.body.user as { id: number; role: string } };
}

describe('customers who sign themselves up', () => {
  it('are kept out of every CRM route', async () => {
    const { agent, user } = await signUp();
    expect(user.role).toBe('customer');
    for (const path of [
      '/api/customers',
      '/api/accounts',
      '/api/contacts',
      '/api/services',
      '/api/interactions',
      '/api/jobs',
      '/api/users',
    ]) {
      expect((await agent.get(path)).status, path).toBe(403);
    }
    expect((await agent.get('/api/auth/me')).status).toBe(200);
  });
});

describe('Team API', () => {
  it('only lets managers list users', async () => {
    for (const role of ['associate', 'technician'] as const) {
      const staff = await loginAs(app, role);
      expect((await staff.get('/api/users')).status).toBe(403);
    }
    const manager = await loginAs(app, 'manager');
    const res = await manager.get('/api/users');
    expect(res.status).toBe(200);
    expect(res.body.users[0]).not.toHaveProperty('password_hash');
  });

  it('lets a manager promote a customer, and the promotion reaches their open session', async () => {
    const { agent, user } = await signUp();
    const manager = await loginAs(app, 'manager');
    const res = await manager.patch(`/api/users/${user.id}/role`).send({ role: 'associate' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('associate');
    expect((await agent.get('/api/customers')).status).toBe(200);
    expect((await agent.get('/api/auth/me')).body.user.role).toBe('associate');

    await manager.patch(`/api/users/${user.id}/role`).send({ role: 'customer' });
    expect((await agent.get('/api/customers')).status).toBe(403);
  });

  it('does not let associates or technicians promote anyone', async () => {
    const { user } = await signUp();
    for (const role of ['associate', 'technician'] as const) {
      const staff = await loginAs(app, role);
      const res = await staff.patch(`/api/users/${user.id}/role`).send({ role: 'associate' });
      expect(res.status).toBe(403);
    }
  });

  it('refuses to make managers, change a manager, or change your own role', async () => {
    const { user } = await signUp();
    const manager = await loginAs(app, 'manager');
    expect(
      (await manager.patch(`/api/users/${user.id}/role`).send({ role: 'manager' })).status,
    ).toBe(400);

    const me = (await manager.get('/api/auth/me')).body.user;
    expect(
      (await manager.patch(`/api/users/${me.id}/role`).send({ role: 'customer' })).status,
    ).toBe(409);

    const other = await loginAs(app, 'manager');
    const otherMe = (await other.get('/api/auth/me')).body.user;
    expect(
      (await manager.patch(`/api/users/${otherMe.id}/role`).send({ role: 'associate' })).status,
    ).toBe(409);
    expect((await manager.patch('/api/users/9999/role').send({ role: 'associate' })).status).toBe(
      404,
    );
  });
});

describe('Adding a team member', () => {
  const sam = { name: 'Sam Tech', email: 'sam@example.com', role: 'technician' };

  it('creates the staff account and emails a link to choose a password', async () => {
    const manager = await loginAs(app, 'manager');
    const res = await manager.post('/api/users').send(sam);
    expect(res.status).toBe(201);
    expect(res.body.invited).toBe(true);
    expect(res.body.user).toMatchObject({ name: 'Sam Tech', role: 'technician' });
    expect(res.body.user).not.toHaveProperty('password_hash');

    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.to).toBe(sam.email);
    expect(outbox[0]!.text).toContain('7 days');
    const token = outbox[0]!.text.match(/reset-password\?token=([\w-]+)/)![1];

    // Nobody can sign in until Sam picks a password from the link.
    const chosen = 'a-brand-new-password';
    expect(
      (await request(app).post('/api/auth/reset-password').send({ token, password: chosen }))
        .status,
    ).toBe(204);
    const agent = request.agent(app);
    const login = await agent.post('/api/auth/login').send({ email: sam.email, password: chosen });
    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({ role: 'technician', emailVerified: true });
    expect((await agent.get('/api/jobs')).status).toBe(200);
  });

  it('only lets managers add people, and only as associates or technicians', async () => {
    for (const role of ['associate', 'technician', 'customer'] as const) {
      const someone = await loginAs(app, role);
      expect((await someone.post('/api/users').send(sam)).status).toBe(403);
    }
    const manager = await loginAs(app, 'manager');
    for (const role of ['manager', 'customer']) {
      expect((await manager.post('/api/users').send({ ...sam, role })).status).toBe(400);
    }
    expect((await manager.post('/api/users').send({ ...sam, email: 'nope' })).status).toBe(400);
    expect(outbox).toHaveLength(0);
  });

  it('refuses an email that already has an account, whatever its case', async () => {
    await signUp('sam@example.com');
    const manager = await loginAs(app, 'manager');
    const res = await manager.post('/api/users').send({ ...sam, email: 'SAM@example.com' });
    expect(res.status).toBe(409);
    expect(res.body.details.email).toBeDefined();
  });
});
