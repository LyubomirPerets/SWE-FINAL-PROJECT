import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();

beforeEach(async () => {
  await pool.query('TRUNCATE users, "session" RESTART IDENTITY CASCADE');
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
