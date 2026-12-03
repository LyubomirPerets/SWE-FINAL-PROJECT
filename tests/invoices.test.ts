import { createHmac } from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { closePool, pool } from '../src/db/pool.js';
import { verifyWebhookSignature } from '../src/lib/stripe.js';
import { loginAs } from './helpers.js';

const app = createApp();
const WEBHOOK_SECRET = 'whsec_test_secret';

let jobId: number;
let otherJobId: number;

async function customer(email: string) {
  const hash = await bcrypt.hash('supersecret1', 4);
  await pool.query(
    `INSERT INTO users (email, password_hash, name, role, email_verified_at)
     VALUES ($1, $2, 'Jane Doe', 'customer', now())`,
    [email, hash],
  );
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email, password: 'supersecret1' });
  return agent;
}

async function accountWithJob(name: string, email: string): Promise<number> {
  const { rows } = await pool.query(`INSERT INTO accounts (name) VALUES ($1) RETURNING id`, [name]);
  const accountId = rows[0].id;
  await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, email_address)
     VALUES ($1, 'A', 'B', $2)`,
    [accountId, email],
  );
  const job = await pool.query(
    `INSERT INTO jobs (account_id, service_type, scheduled_at, status)
     VALUES ($1, 'plumbing', '2026-12-01T15:00:00Z', 'completed') RETURNING id`,
    [accountId],
  );
  return Number(job.rows[0].id);
}

async function invoice(id = jobId, amount: number | string = 129.99) {
  const office = await loginAs(app, 'associate');
  const res = await office
    .post('/api/invoices')
    .send({ jobId: id, amount, description: 'Replaced kitchen faucet' });
  return { office, res };
}

/** A Stripe Checkout Session as the API returns it. */
const session = (invoiceId: number, paid: boolean) => ({
  id: 'cs_test_123',
  url: 'https://checkout.stripe.com/c/pay/cs_test_123',
  payment_status: paid ? 'paid' : 'unpaid',
  payment_intent: paid ? 'pi_test_456' : null,
  metadata: { invoice_id: String(invoiceId) },
});

function signed(body: string, secret = WEBHOOK_SECRET, at = Math.floor(Date.now() / 1000)) {
  const sig = createHmac('sha256', secret).update(`${at}.${body}`).digest('hex');
  return `t=${at},v1=${sig}`;
}

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, "session" RESTART IDENTITY CASCADE');
  jobId = await accountWithJob('Jane Doe', 'jane@example.com');
  otherJobId = await accountWithJob('Someone Else', 'other@example.com');
  config.STRIPE_SECRET_KEY = 'sk_test_fake';
  config.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
});

afterEach(() => {
  vi.unstubAllGlobals();
  config.STRIPE_SECRET_KEY = undefined;
  config.STRIPE_WEBHOOK_SECRET = undefined;
});

afterAll(async () => {
  await closePool();
});

describe('invoices (office)', () => {
  it('creates an invoice in cents and shows it on the job', async () => {
    const { office, res } = await invoice(jobId, '129.99');
    expect(res.status).toBe(201);
    expect(res.body.invoice).toMatchObject({
      jobId,
      amountCents: 12999,
      status: 'open',
      accountName: 'Jane Doe',
    });
    const job = (await office.get(`/api/jobs/${jobId}`)).body.job;
    expect(job.invoice).toEqual({ id: res.body.invoice.id, amountCents: 12999, status: 'open' });
  });

  it('allows one live invoice per job, and a new one after voiding', async () => {
    const { office, res } = await invoice();
    expect((await invoice()).res.status).toBe(409);
    const voided = await office.post(`/api/invoices/${res.body.invoice.id}/void`);
    expect(voided.body.invoice.status).toBe('void');
    expect((await invoice(jobId, 99)).res.status).toBe(201);
    expect((await office.post(`/api/invoices/${res.body.invoice.id}/void`)).status).toBe(409);
  });

  it('validates the amount and the job', async () => {
    expect((await invoice(jobId, 0.1)).res.status).toBe(400);
    expect((await invoice(9999)).res.status).toBe(404);
  });

  it('is for office staff', async () => {
    const tech = await loginAs(app, 'technician');
    expect((await tech.get('/api/invoices')).status).toBe(403);
  });
});

describe('paying an invoice (customer)', () => {
  it('lists the customer’s invoices in their portal', async () => {
    await invoice();
    await invoice(otherJobId);
    const jane = await customer('jane@example.com');
    const res = await jane.get('/api/portal');
    expect(res.body.paymentsEnabled).toBe(true);
    expect(res.body.invoices).toHaveLength(1);
    expect(res.body.invoices[0]).toMatchObject({ amountCents: 12999, status: 'open' });
  });

  it('starts a Stripe Checkout for their own open invoice', async () => {
    const id = (await invoice()).res.body.invoice.id;
    const fetch = vi.fn(async () => new Response(JSON.stringify(session(id, false))));
    vi.stubGlobal('fetch', fetch);
    const jane = await customer('jane@example.com');

    const res = await jane.post(`/api/portal/invoices/${id}/checkout`);
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://checkout.stripe.com/c/pay/cs_test_123');

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk_test_fake');
    expect(headers['Idempotency-Key']).toMatch(new RegExp(`^invoice-${id}-`));
    const form = new URLSearchParams(String(init.body));
    expect(form.get('mode')).toBe('payment');
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('12999');
    expect(form.get('line_items[0][price_data][product_data][name]')).toBe(
      'Plumbing: Replaced kitchen faucet',
    );
    expect(form.get('metadata[invoice_id]')).toBe(String(id));
    expect(form.get('customer_email')).toBe('jane@example.com');
    expect(form.get('success_url')).toBe(`${config.APP_URL}/portal?paid={CHECKOUT_SESSION_ID}`);
  });

  it('refuses someone else’s invoice and a paid one', async () => {
    const other = (await invoice(otherJobId)).res.body.invoice.id;
    const jane = await customer('jane@example.com');
    expect((await jane.post(`/api/portal/invoices/${other}/checkout`)).status).toBe(404);

    const mine = (await invoice()).res.body.invoice.id;
    await pool.query(`UPDATE invoices SET status = 'paid' WHERE id = $1`, [mine]);
    expect((await jane.post(`/api/portal/invoices/${mine}/checkout`)).status).toBe(409);
  });

  it('says so when payments aren’t set up', async () => {
    const id = (await invoice()).res.body.invoice.id;
    config.STRIPE_SECRET_KEY = undefined;
    const jane = await customer('jane@example.com');
    const res = await jane.post(`/api/portal/invoices/${id}/checkout`);
    expect(res.status).toBe(503);
  });

  it('marks the invoice paid on return, if Stripe says it’s paid', async () => {
    const id = (await invoice()).res.body.invoice.id;
    const jane = await customer('jane@example.com');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(session(id, false)))),
    );
    const unpaid = await jane
      .post('/api/portal/invoices/confirm')
      .send({ sessionId: 'cs_test_123' });
    expect(unpaid.body.invoice.status).toBe('open');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(session(id, true)))),
    );
    const paid = await jane.post('/api/portal/invoices/confirm').send({ sessionId: 'cs_test_123' });
    expect(paid.body.invoice).toMatchObject({ status: 'paid' });
    expect(paid.body.invoice.paidAt).not.toBeNull();
  });

  it('won’t confirm a payment for someone else’s invoice', async () => {
    const other = (await invoice(otherJobId)).res.body.invoice.id;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(session(other, true)))),
    );
    const jane = await customer('jane@example.com');
    const res = await jane.post('/api/portal/invoices/confirm').send({ sessionId: 'cs_x' });
    expect(res.status).toBe(404);
    const { rows } = await pool.query('SELECT status FROM invoices WHERE id = $1', [other]);
    expect(rows[0].status).toBe('open');
  });
});

describe('Stripe webhook', () => {
  const event = (invoiceId: number) =>
    JSON.stringify({
      type: 'checkout.session.completed',
      data: { object: session(invoiceId, true) },
    });

  it('marks the invoice paid when the signature is valid', async () => {
    const id = (await invoice()).res.body.invoice.id;
    const body = event(id);
    const res = await request(app)
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signed(body))
      .send(body);
    expect(res.status).toBe(200);
    const { rows } = await pool.query(
      'SELECT status, stripe_payment_id FROM invoices WHERE id = $1',
      [id],
    );
    expect(rows[0]).toEqual({ status: 'paid', stripe_payment_id: 'pi_test_456' });
  });

  it('rejects a forged or replayed event', async () => {
    const id = (await invoice()).res.body.invoice.id;
    const body = event(id);
    const forged = await request(app)
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signed(body, 'whsec_wrong'))
      .send(body);
    expect(forged.status).toBe(400);
    const old = Math.floor(Date.now() / 1000) - 3600;
    const replayed = await request(app)
      .post('/api/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', signed(body, WEBHOOK_SECRET, old))
      .send(body);
    expect(replayed.status).toBe(400);
    const { rows } = await pool.query('SELECT status FROM invoices WHERE id = $1', [id]);
    expect(rows[0].status).toBe('open');
  });

  it('rejects a missing or malformed signature header', () => {
    const body = Buffer.from('{}');
    expect(verifyWebhookSignature(body, undefined, WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, 't=abc,v1=00', WEBHOOK_SECRET)).toBe(false);
    expect(verifyWebhookSignature(body, signed('{}'), WEBHOOK_SECRET)).toBe(true);
  });
});
