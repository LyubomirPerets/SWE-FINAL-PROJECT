import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();
const PASSWORD = 'supersecret1';

let accountId: number;
let otherAccountId: number;
let leadId: number;

const quote = (over: Record<string, unknown> = {}) => ({
  accountId,
  serviceType: 'hvac',
  title: 'Heat pump install',
  lines: [
    { description: '3-ton heat pump', quantity: 1, unitPrice: '4,200.00' },
    { description: 'Labour (hours)', quantity: 2.5, unitPrice: 100.1 },
  ],
  ...over,
});

async function addUser(email: string, role: string) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, role, email_verified_at)
     VALUES ($1, $2, $1, $3, now()) RETURNING id`,
    [email, hash, role],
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

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, customers, "session" RESTART IDENTITY CASCADE');
  const a = await pool.query(
    `INSERT INTO accounts (name) VALUES ('Jane Doe'), ('Someone Else') RETURNING id`,
  );
  accountId = Number(a.rows[0].id);
  otherAccountId = Number(a.rows[1].id);
  await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, email_address)
     VALUES ($1, 'Jane', 'Doe', 'jane@example.com'), ($2, 'Sam', 'Else', 'sam@example.com')`,
    [accountId, otherAccountId],
  );
  const c = await pool.query(
    `INSERT INTO customers (first_name, last_name, phone, status, service)
     VALUES ('Lee', 'Lead', '555', 'lead', 'plumbing') RETURNING id`,
  );
  leadId = Number(c.rows[0].id);
});

afterAll(async () => {
  await closePool();
});

describe('quotes (office)', () => {
  it('are for office staff only', async () => {
    expect((await request(app).get('/api/quotes')).status).toBe(401);
    for (const role of ['technician', 'customer'] as const) {
      const agent = await loginAs(app, role);
      expect((await agent.get('/api/quotes')).status, role).toBe(403);
      expect((await agent.post('/api/quotes').send(quote())).status, role).toBe(403);
    }
  });

  it('totals the lines to the cent and numbers the quote', async () => {
    const office = await loginAs(app, 'associate');
    const res = await office.post('/api/quotes').send(quote());
    expect(res.status).toBe(201);
    expect(res.body.quote).toMatchObject({
      number: 'Q-0001',
      accountId,
      customerId: null,
      recipientName: 'Jane Doe',
      status: 'draft',
      // $4,200.00 + 2.5 × $100.10 = $4,450.25
      totalCents: 445_025,
      lines: [
        {
          description: '3-ton heat pump',
          quantity: 1,
          unitPriceCents: 420_000,
          amountCents: 420_000,
        },
        {
          description: 'Labour (hours)',
          quantity: 2.5,
          unitPriceCents: 10_010,
          amountCents: 25_025,
        },
      ],
    });
  });

  it('needs exactly one recipient, a line, and real references', async () => {
    const office = await loginAs(app, 'associate');
    const bad = [
      quote({ customerId: leadId }),
      quote({ accountId: undefined }),
      quote({ lines: [] }),
      quote({ lines: [{ description: 'x', quantity: 0, unitPrice: 1 }] }),
      quote({ lines: [{ description: 'x', quantity: 1, unitPrice: -5 }] }),
    ];
    for (const body of bad) expect((await office.post('/api/quotes').send(body)).status).toBe(400);
    const missing = await office.post('/api/quotes').send(quote({ accountId: 999 }));
    expect(missing.status).toBe(400);
    expect(missing.body.details).toEqual({ accountId: ['Account not found'] });
  });

  it('edits drafts and sent quotes, then locks them once decided', async () => {
    const office = await loginAs(app, 'manager');
    const id = (await office.post('/api/quotes').send(quote())).body.quote.id;
    const edited = await office.patch(`/api/quotes/${id}`).send({
      title: 'Heat pump + thermostat',
      lines: [{ description: 'All in', quantity: 1, unitPrice: 5000 }],
    });
    expect(edited.body.quote).toMatchObject({
      title: 'Heat pump + thermostat',
      totalCents: 500_000,
    });
    expect(edited.body.quote.lines).toHaveLength(1);

    expect((await office.post(`/api/quotes/${id}/send`)).body.quote.status).toBe('sent');
    expect((await office.post(`/api/quotes/${id}/send`)).status).toBe(409);
    expect((await office.patch(`/api/quotes/${id}`).send({ title: 'Still editable' })).status).toBe(
      200,
    );
    expect((await office.post(`/api/quotes/${id}/decline`)).body.quote.status).toBe('declined');
    expect((await office.patch(`/api/quotes/${id}`).send({ title: 'Too late' })).status).toBe(409);
    expect((await office.post(`/api/quotes/${id}/accept`)).status).toBe(409);
    // Declined quotes can still be cleared away; accepted ones are kept as a record.
    expect((await office.delete(`/api/quotes/${id}`)).status).toBe(204);
  });

  it('sending a quote to a lead makes them an opportunity', async () => {
    const office = await loginAs(app, 'associate');
    const res = await office
      .post('/api/quotes')
      .send(quote({ accountId: undefined, customerId: leadId, serviceType: 'plumbing' }));
    expect(res.body.quote).toMatchObject({ recipientName: 'Lee Lead', leadStatus: 'lead' });
    const sent = await office.post(`/api/quotes/${res.body.quote.id}/send`);
    expect(sent.body.quote.leadStatus).toBe('opportunity');
    const lead = (await office.get(`/api/customers/${leadId}`)).body.customer;
    expect(lead.status).toBe('opportunity');
  });

  it('accepting an account’s quote can book the visit; a lead’s can’t', async () => {
    const office = await loginAs(app, 'manager');
    const tech = await addUser('tech@example.com', 'technician');
    const id = (await office.post('/api/quotes').send(quote())).body.quote.id;
    // A bad technician is refused before anything changes.
    const bad = await office
      .post(`/api/quotes/${id}/accept`)
      .send({ scheduledAt: '2026-12-20T15:00:00Z', assignedTo: 999 });
    expect(bad.status).toBe(400);
    expect((await office.get(`/api/quotes/${id}`)).body.quote.status).toBe('draft');

    const res = await office
      .post(`/api/quotes/${id}/accept`)
      .send({ scheduledAt: '2026-12-20T15:00:00Z', assignedTo: tech });
    expect(res.status).toBe(200);
    expect(res.body.quote).toMatchObject({ status: 'accepted', jobId: res.body.job.id });
    expect(res.body.job).toMatchObject({
      accountId,
      serviceType: 'hvac',
      assignedTo: tech,
      notes: 'From quote Q-0001: Heat pump install',
    });
    expect((await office.delete(`/api/quotes/${id}`)).status).toBe(409);

    const leadQuote = (
      await office.post('/api/quotes').send(quote({ accountId: undefined, customerId: leadId }))
    ).body.quote.id;
    const refused = await office
      .post(`/api/quotes/${leadQuote}/accept`)
      .send({ scheduledAt: '2026-12-20T15:00:00Z' });
    expect(refused.status).toBe(409);
    expect((await office.post(`/api/quotes/${leadQuote}/accept`)).body.quote.status).toBe(
      'accepted',
    );
  });

  it('moves a lead’s quotes to their account when they convert', async () => {
    const office = await loginAs(app, 'associate');
    const id = (
      await office.post('/api/quotes').send(quote({ accountId: undefined, customerId: leadId }))
    ).body.quote.id;
    await office.post(`/api/quotes/${id}/send`);
    const converted = await office.post(`/api/customers/${leadId}/convert`);
    expect(converted.status).toBe(201);
    const moved = (await office.get(`/api/quotes/${id}`)).body.quote;
    expect(moved).toMatchObject({ customerId: null, accountId: converted.body.account.id });
  });

  it('adds up the open pipeline and quotes won for Insights', async () => {
    const office = await loginAs(app, 'manager');
    const a = (await office.post('/api/quotes').send(quote())).body.quote.id;
    const b = (await office.post('/api/quotes').send(quote())).body.quote.id;
    const c = (await office.post('/api/quotes').send(quote())).body.quote.id;
    await office.post('/api/quotes').send(quote()); // a draft: not in the pipeline
    for (const id of [a, b, c]) await office.post(`/api/quotes/${id}/send`);
    await office.post(`/api/quotes/${b}/accept`);
    await office.post(`/api/quotes/${c}/decline`);
    const { body } = await office.get('/api/metrics/summary');
    expect(body.quotes).toEqual({
      openCount: 1,
      openCents: 445_025,
      accepted: 1,
      acceptedCents: 445_025,
      declined: 1,
      acceptRate: 0.5,
    });
  });
});

describe('quotes (portal)', () => {
  it('shows a customer their sent quotes and lets them accept one', async () => {
    const office = await loginAs(app, 'associate');
    const sent = (await office.post('/api/quotes').send(quote())).body.quote.id;
    await office.post(`/api/quotes/${sent}/send`);
    await office.post('/api/quotes').send(quote({ title: 'Secret draft' }));
    const theirs = (await office.post('/api/quotes').send(quote({ accountId: otherAccountId })))
      .body.quote.id;
    await office.post(`/api/quotes/${theirs}/send`);

    await addUser('jane@example.com', 'customer');
    const jane = await login('jane@example.com');
    const portal = (await jane.get('/api/portal')).body;
    expect(portal.quotes.map((q: { title: string }) => q.title)).toEqual(['Heat pump install']);
    expect(portal.quotes[0]).not.toHaveProperty('createdBy');

    expect((await jane.post(`/api/portal/quotes/${theirs}/accept`)).status).toBe(404);
    const accepted = await jane.post(`/api/portal/quotes/${sent}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.body.quote.status).toBe('accepted');
    expect((await jane.post(`/api/portal/quotes/${sent}/accept`)).status).toBe(409);

    // The office gets a request to book it; scheduling that links the visit to the quote.
    const { requests } = (await office.get('/api/service-requests?status=open')).body;
    expect(requests).toHaveLength(1);
    expect(requests[0].details).toContain('Accepted quote Q-0001');
    const scheduled = await office
      .post(`/api/service-requests/${requests[0].id}/schedule`)
      .send({ scheduledAt: '2026-12-21T14:00:00Z' });
    expect(scheduled.status).toBe(201);
    expect((await office.get(`/api/quotes/${sent}`)).body.quote.jobId).toBe(scheduled.body.job.id);
  });

  it('lets a customer decline, but not answer a draft', async () => {
    const office = await loginAs(app, 'associate');
    const draft = (await office.post('/api/quotes').send(quote())).body.quote.id;
    await addUser('jane@example.com', 'customer');
    const jane = await login('jane@example.com');
    expect((await jane.post(`/api/portal/quotes/${draft}/decline`)).status).toBe(404);
    await office.post(`/api/quotes/${draft}/send`);
    const res = await jane.post(`/api/portal/quotes/${draft}/decline`);
    expect(res.body.quote.status).toBe('declined');
  });
});
