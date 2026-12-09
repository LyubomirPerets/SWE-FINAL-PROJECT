import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import type { Role } from '../src/modules/users/user.service.js';

const app = createApp();
const PASSWORD = 'supersecret1';

let otherCompany: number;

/** A signed-in agent for a new user of `role` in `companyId`. */
async function member(companyId: number, role: Role, email = `${role}-${Math.random()}@x.com`) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, name, role, company_id, email_verified_at)
     VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
    [email, hash, `${role} ${companyId}`, role, companyId],
  );
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { agent, id: Number(rows[0]!.id) };
}

beforeEach(async () => {
  await pool.query(
    'TRUNCATE users, accounts, customers, services, "session" RESTART IDENTITY CASCADE',
  );
  await pool.query('DELETE FROM companies WHERE id <> 1');
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO companies (name, plan, subscription_status) VALUES ('Acme HVAC', 'team', 'trialing')
     RETURNING id`,
  );
  otherCompany = Number(rows[0]!.id);
});

afterAll(async () => {
  await closePool();
});

describe('companies are kept apart', () => {
  it('hides another company’s accounts, leads and services', async () => {
    const demo = await member(1, 'manager');
    const acme = await member(otherCompany, 'manager');

    const account = await demo.agent.post('/api/accounts').send({ name: 'Demo Household' });
    expect(account.status).toBe(201);
    const accountId = account.body.account.id;
    await demo.agent
      .post('/api/customers')
      .send({ firstName: 'Lee', lastName: 'Lead', phone: '555-0100', service: 'hvac' });

    const list = await acme.agent.get('/api/accounts');
    expect(list.status).toBe(200);
    expect(list.body.accounts).toEqual([]);
    expect((await acme.agent.get(`/api/accounts/${accountId}`)).status).toBe(404);
    expect(
      (await acme.agent.patch(`/api/accounts/${accountId}`).send({ name: 'Mine now' })).status,
    ).toBe(404);
    expect((await acme.agent.delete(`/api/accounts/${accountId}`)).status).toBe(404);
    expect((await acme.agent.get('/api/customers')).body.customers).toEqual([]);

    // Still there for its own company.
    expect((await demo.agent.get(`/api/accounts/${accountId}`)).body.account.name).toBe(
      'Demo Household',
    );
  });

  it('stamps new rows with the signed-in user’s company', async () => {
    const acme = await member(otherCompany, 'manager');
    const res = await acme.agent.post('/api/accounts').send({ name: 'Acme Customer' });
    expect(res.status).toBe(201);
    const { rows } = await pool.query('SELECT company_id FROM accounts WHERE id = $1', [
      res.body.account.id,
    ]);
    expect(Number(rows[0].company_id)).toBe(otherCompany);
  });

  it('lets each company use the same service name', async () => {
    const demo = await member(1, 'manager');
    const acme = await member(otherCompany, 'manager');
    const service = { name: 'Furnace tune-up', price: 99 };
    expect((await demo.agent.post('/api/services').send(service)).status).toBe(201);
    expect((await acme.agent.post('/api/services').send(service)).status).toBe(201);
    expect((await acme.agent.post('/api/services').send(service)).status).toBe(409);
  });

  it('won’t attach rows to another company’s account by id', async () => {
    const demo = await member(1, 'manager');
    const acme = await member(otherCompany, 'manager');
    const accountId = (await demo.agent.post('/api/accounts').send({ name: 'Demo Household' })).body
      .account.id;
    const contact = await acme.agent
      .post('/api/contacts')
      .send({ accountId, firstName: 'Sneaky', lastName: 'Pete', phone: '555-0101' });
    expect(contact.status).toBeGreaterThanOrEqual(400);
    expect(contact.status).toBeLessThan(500);
    const job = await acme.agent
      .post('/api/jobs')
      .send({ accountId, serviceType: 'hvac', scheduledAt: '2027-01-05T15:00:00Z' });
    expect(job.status).toBeGreaterThanOrEqual(400);
    expect(job.status).toBeLessThan(500);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM contacts');
    expect(rows[0].n).toBe(0);
  });

  it('won’t assign another company’s technician', async () => {
    const acme = await member(otherCompany, 'manager');
    const demoTech = await member(1, 'technician');
    const accountId = (await acme.agent.post('/api/accounts').send({ name: 'Acme Customer' })).body
      .account.id;
    const job = await acme.agent.post('/api/jobs').send({
      accountId,
      serviceType: 'hvac',
      scheduledAt: '2027-01-05T15:00:00Z',
      assignedTo: demoTech.id,
    });
    expect(job.status).toBeGreaterThanOrEqual(400);
    expect(job.status).toBeLessThan(500);
  });

  it('shows a manager only their own team, and won’t let them change anyone else', async () => {
    await member(1, 'manager');
    const demoTech = await member(1, 'technician');
    const acme = await member(otherCompany, 'manager');
    const team = await acme.agent.get('/api/users');
    expect(team.body.users.map((u: { role: string }) => u.role)).toEqual(['manager']);
    const change = await acme.agent
      .patch(`/api/users/${demoTech.id}/role`)
      .send({ role: 'customer' });
    expect(change.status).toBe(404);
    expect((await acme.agent.post(`/api/users/${demoTech.id}/deactivate`)).status).toBe(404);
  });

  it('keeps metrics to the company’s own numbers', async () => {
    const demo = await member(1, 'manager');
    const acme = await member(otherCompany, 'manager');
    await demo.agent
      .post('/api/customers')
      .send({ firstName: 'Lee', lastName: 'Lead', phone: '555-0100', service: 'hvac' });
    const mine = await acme.agent.get('/api/metrics/summary');
    expect(mine.status).toBe(200);
    expect(mine.body.pipeline.leads).toBe(0);
    expect((await demo.agent.get('/api/metrics/summary')).body.pipeline.leads).toBe(1);
  });
});

describe('signing up', () => {
  it('puts a new customer in the demo business, even from a browser signed in elsewhere', async () => {
    const acme = await member(otherCompany, 'manager');
    const res = await acme.agent
      .post('/api/auth/signup')
      .send({ name: 'New Person', email: 'new@example.com', password: 'a-long-new-password-1' });
    expect(res.status).toBe(201);
    const { rows } = await pool.query(
      `SELECT company_id FROM users WHERE email = 'new@example.com'`,
    );
    expect(Number(rows[0].company_id)).toBe(1);
  });
});

describe('subscriptions', () => {
  it('locks staff out once the subscription has ended, but not billing', async () => {
    const acme = await member(otherCompany, 'manager');
    await pool.query(`UPDATE companies SET subscription_status = 'canceled' WHERE id = $1`, [
      otherCompany,
    ]);
    const res = await acme.agent.get('/api/accounts');
    expect(res.status).toBe(402);
    expect(res.body.code).toBe('subscription_inactive');
    expect((await acme.agent.get('/api/auth/me')).status).toBe(200);
  });
});
