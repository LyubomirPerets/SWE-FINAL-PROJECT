import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();
const PASSWORD = 'supersecret1';

let janeAccount: number;
let otherAccount: number;

/** A signed-in customer. Confirmed email unless told otherwise. */
async function customer(email: string, { verified = true, name = 'Jane Doe' } = {}) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role, email_verified_at)
     VALUES ($1, $2, $3, 'customer', $4)`,
    [email, hash, name, verified ? new Date() : null],
  );
  const agent = request.agent(app);
  expect((await agent.post('/api/auth/login').send({ email, password: PASSWORD })).status).toBe(
    200,
  );
  return agent;
}

async function addAccount(name: string, contactEmail: string): Promise<number> {
  const { rows } = await pool.query(
    `INSERT INTO accounts (name, address_1, city) VALUES ($1, '14 Maple Ave', 'Springfield')
     RETURNING id`,
    [name],
  );
  const id = Number(rows[0].id);
  await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, email_address)
     VALUES ($1, 'Jane', 'Doe', $2)`,
    [id, contactEmail],
  );
  return id;
}

async function addJob(accountId: number, scheduledAt: string, notes = 'Gate code 1234') {
  const { rows } = await pool.query(
    `INSERT INTO jobs (account_id, service_type, scheduled_at, notes)
     VALUES ($1, 'hvac', $2, $3) RETURNING id`,
    [accountId, scheduledAt, notes],
  );
  return Number(rows[0].id);
}

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, customers, "session" RESTART IDENTITY CASCADE');
  janeAccount = await addAccount('Jane Doe', 'Jane@Example.com');
  otherAccount = await addAccount('Someone Else', 'other@example.com');
});

afterAll(async () => {
  await closePool();
});

describe('customer portal', () => {
  it('is for customers only', async () => {
    expect((await request(app).get('/api/portal')).status).toBe(401);
    const staff = await loginAs(app, 'associate');
    expect((await staff.get('/api/portal')).status).toBe(403);
  });

  it('shows the accounts whose contacts have the customer’s email, and their visits', async () => {
    await addJob(janeAccount, '2026-12-20T15:00:00Z');
    await addJob(otherAccount, '2026-12-21T15:00:00Z');
    const jane = await customer('jane@example.com');

    const res = await jane.get('/api/portal');
    expect(res.status).toBe(200);
    expect(res.body.accounts).toEqual([
      {
        id: janeAccount,
        name: 'Jane Doe',
        isBusiness: false,
        address: '14 Maple Ave, Springfield',
        services: [],
      },
    ]);
    expect(res.body.visits).toHaveLength(1);
    expect(res.body.visits[0]).toMatchObject({ accountId: janeAccount, serviceType: 'hvac' });
    // Internal job notes stay internal.
    expect(res.body.visits[0].notes).toBeUndefined();
  });

  it('shows nothing until the email is confirmed', async () => {
    await addJob(janeAccount, '2026-12-20T15:00:00Z');
    const jane = await customer('jane@example.com', { verified: false });
    const res = await jane.get('/api/portal');
    expect(res.body).toMatchObject({ emailVerified: false, accounts: [], visits: [] });
    const sent = await jane
      .post('/api/portal/requests')
      .send({ serviceType: 'hvac', details: 'No heat' });
    expect(sent.status).toBe(403);
  });

  it('sends a linked customer’s request to the office queue', async () => {
    const jane = await customer('jane@example.com');
    const res = await jane
      .post('/api/portal/requests')
      .send({ serviceType: 'plumbing', details: 'Leaky faucet', preferredDate: '2026-12-22' });
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({
      accountId: janeAccount,
      serviceType: 'plumbing',
      preferredDate: '2026-12-22',
      status: 'open',
      requesterEmail: 'jane@example.com',
    });
    expect((await jane.get('/api/portal')).body.requests).toHaveLength(1);
  });

  it('refuses a request for someone else’s account', async () => {
    const jane = await customer('jane@example.com');
    const res = await jane
      .post('/api/portal/requests')
      .send({ accountId: otherAccount, serviceType: 'hvac', details: 'Hi' });
    expect(res.status).toBe(400);
    expect(res.body.details.accountId).toBeDefined();
  });

  it('turns a request from a customer without an account into a lead', async () => {
    const sam = await customer('sam@example.com', { name: 'Sam van der Berg' });
    const res = await sam.post('/api/portal/requests').send({
      serviceType: 'tree',
      details: 'Dead oak over the garage',
      phone: '555-0199',
      address: '9 Elm St',
      preferredDate: '2027-01-05',
    });
    expect(res.status).toBe(201);
    expect(res.body.lead).toMatchObject({ serviceType: 'tree' });

    const { rows } = await pool.query('SELECT * FROM customers');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      first_name: 'Sam',
      last_name: 'van der Berg',
      email: 'sam@example.com',
      phone: '555-0199',
      address: '9 Elm St',
      service: 'tree',
      status: 'lead',
      preferred_contact: 'call',
    });
    expect(rows[0].notes).toContain('Dead oak over the garage');
    expect(rows[0].notes).toContain('2027-01-05');
    expect((await sam.get('/api/portal')).body.leads).toHaveLength(1);
  });

  it('lets a customer cancel only their own open requests', async () => {
    const jane = await customer('jane@example.com');
    const { id } = (
      await jane.post('/api/portal/requests').send({ serviceType: 'hvac', details: 'No heat' })
    ).body.request;
    const other = await customer('other@example.com', { name: 'Other Person' });
    expect((await other.delete(`/api/portal/requests/${id}`)).status).toBe(404);

    const res = await jane.delete(`/api/portal/requests/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.request.status).toBe('cancelled');
    expect((await jane.delete(`/api/portal/requests/${id}`)).status).toBe(409);
  });
});

describe('office request queue', () => {
  async function openRequest() {
    const jane = await customer('jane@example.com');
    return (
      await jane
        .post('/api/portal/requests')
        .send({ serviceType: 'plumbing', details: 'Leaky faucet' })
    ).body.request.id as number;
  }

  it('is for office staff only', async () => {
    const tech = await loginAs(app, 'technician');
    expect((await tech.get('/api/service-requests')).status).toBe(403);
  });

  it('schedules a request as a job for the same account and trade', async () => {
    const id = await openRequest();
    const office = await loginAs(app, 'associate');
    expect((await office.get('/api/service-requests?status=open')).body.requests).toHaveLength(1);

    const res = await office
      .post(`/api/service-requests/${id}/schedule`)
      .send({ scheduledAt: '2026-12-22T14:00:00Z' });
    expect(res.status).toBe(201);
    expect(res.body.job).toMatchObject({
      accountId: janeAccount,
      serviceType: 'plumbing',
      notes: 'Customer request: Leaky faucet',
    });
    expect(res.body.request).toMatchObject({ status: 'scheduled', jobId: res.body.job.id });
    expect((await office.get('/api/service-requests?status=open')).body.requests).toHaveLength(0);
  });

  it('handles a request only once, without leaving a duplicate job', async () => {
    const id = await openRequest();
    const office = await loginAs(app, 'manager');
    const at = { scheduledAt: '2026-12-22T14:00:00Z' };
    const results = await Promise.all([
      office.post(`/api/service-requests/${id}/schedule`).send(at),
      office.post(`/api/service-requests/${id}/schedule`).send(at),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM jobs');
    expect(rows[0].n).toBe(1);
  });

  it('declines a request with a reason the customer can see', async () => {
    const id = await openRequest();
    const office = await loginAs(app, 'associate');
    expect((await office.post(`/api/service-requests/${id}/decline`).send({})).status).toBe(400);
    const res = await office
      .post(`/api/service-requests/${id}/decline`)
      .send({ response: 'We don’t service your area yet.' });
    expect(res.body.request).toMatchObject({
      status: 'declined',
      response: 'We don’t service your area yet.',
    });
    expect(
      (
        await office.post(`/api/service-requests/${id}/schedule`).send({
          scheduledAt: '2026-12-22T14:00:00Z',
        })
      ).status,
    ).toBe(409);
  });
});
