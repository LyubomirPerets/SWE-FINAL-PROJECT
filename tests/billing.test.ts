import { createHmac } from 'node:crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();
const WEBHOOK_SECRET = 'whsec_test_secret';
const PASSWORD = 'supersecret1';

let buyerId: number;

async function signIn(email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  return agent;
}

/** A completed subscription Checkout Session, as Stripe returns it with the subscription. */
const completed = (overrides: Record<string, unknown> = {}) => ({
  id: 'cs_test_sub',
  url: null,
  mode: 'subscription',
  status: 'complete',
  payment_status: 'no_payment_required',
  payment_intent: null,
  customer: 'cus_123',
  subscription: {
    id: 'sub_123',
    status: 'trialing',
    customer: 'cus_123',
    cancel_at_period_end: false,
    trial_end: 1_800_000_000,
    items: { data: [{ current_period_end: 1_800_000_000 }] },
    metadata: {},
  },
  metadata: {
    kind: 'lyra_subscription',
    user_id: String(buyerId),
    plan: 'starter',
    company_name: 'Acme Heating',
  },
  ...overrides,
});

const stripeReturns = (body: unknown) => {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body)));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

function signed(body: string) {
  const at = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', WEBHOOK_SECRET).update(`${at}.${body}`).digest('hex');
  return `t=${at},v1=${sig}`;
}

const webhook = (event: unknown) => {
  const body = JSON.stringify(event);
  return request(app)
    .post('/api/stripe/webhook')
    .set('Content-Type', 'application/json')
    .set('Stripe-Signature', signed(body))
    .send(body);
};

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, "session" RESTART IDENTITY CASCADE');
  await pool.query('DELETE FROM companies WHERE id <> 1');
  const hash = await bcrypt.hash(PASSWORD, 4);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, name, role, email_verified_at)
     VALUES ('owner@acme.test', $1, 'Ana Owner', 'customer', now()) RETURNING id`,
    [hash],
  );
  buyerId = Number(rows[0]!.id);
  // Demo data the new workspace must not see.
  await pool.query(`INSERT INTO accounts (name) VALUES ('Demo Household')`);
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

describe('plans', () => {
  it('lists the plans without signing in', async () => {
    const res = await request(app).get('/api/billing/plans');
    expect(res.status).toBe(200);
    expect(res.body.plans.map((p: { id: string }) => p.id)).toEqual([
      'starter',
      'team',
      'business',
    ]);
    expect(res.body.trialDays).toBe(14);
  });
});

describe('buying Lyra', () => {
  it('starts a monthly subscription Checkout with a free trial', async () => {
    const fetch = stripeReturns({ id: 'cs_test_sub', url: 'https://checkout.stripe.com/x' });
    const buyer = await signIn('owner@acme.test');
    const res = await buyer
      .post('/api/billing/checkout')
      .send({ plan: 'team', companyName: 'Acme Heating' });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://checkout.stripe.com/x');

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    const form = new URLSearchParams(String(init.body));
    expect(form.get('mode')).toBe('subscription');
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('4900');
    expect(form.get('line_items[0][price_data][recurring][interval]')).toBe('month');
    expect(form.get('subscription_data[trial_period_days]')).toBe('14');
    expect(form.get('metadata[kind]')).toBe('lyra_subscription');
    expect(form.get('metadata[user_id]')).toBe(String(buyerId));
    expect(form.get('metadata[company_name]')).toBe('Acme Heating');
    expect(form.get('customer_email')).toBe('owner@acme.test');
    expect(form.get('success_url')).toBe(
      `${config.APP_URL}/try/welcome?session_id={CHECKOUT_SESSION_ID}`,
    );
  });

  it('needs a signed-in user, a plan and a company name', async () => {
    stripeReturns({});
    expect((await request(app).post('/api/billing/checkout').send({})).status).toBe(401);
    const buyer = await signIn('owner@acme.test');
    const res = await buyer.post('/api/billing/checkout').send({ plan: 'gold', companyName: '' });
    expect(res.status).toBe(400);
  });

  it('won’t sell a second workspace to staff', async () => {
    stripeReturns({});
    const manager = await loginAs(app, 'manager');
    const res = await manager
      .post('/api/billing/checkout')
      .send({ plan: 'starter', companyName: 'Again' });
    expect(res.status).toBe(409);
  });

  it('sets up an empty workspace with the buyer as its manager', async () => {
    stripeReturns(completed());
    const buyer = await signIn('owner@acme.test');
    const res = await buyer.post('/api/billing/confirm').send({ sessionId: 'cs_test_sub' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('manager');

    const me = await buyer.get('/api/auth/me');
    expect(me.body.user.role).toBe('manager');
    expect(me.body.company).toMatchObject({
      name: 'Acme Heating',
      plan: 'starter',
      status: 'trialing',
      seatsUsed: 1,
      seatLimit: 3,
    });
    expect(me.body.company.trialEndsAt).toBe(new Date(1_800_000_000_000).toISOString());

    // A clean slate: none of the demo business's data.
    expect((await buyer.get('/api/accounts')).body.accounts).toEqual([]);
    const created = await buyer.post('/api/accounts').send({ name: 'First Customer' });
    expect(created.status).toBe(201);
  });

  it('sets the workspace up once, whether the webhook or the return page comes first', async () => {
    stripeReturns(completed());
    const res = await webhook({
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_test_sub', metadata: { kind: 'lyra_subscription' } } },
    });
    expect(res.status).toBe(200);
    const buyer = await signIn('owner@acme.test');
    const again = await buyer.post('/api/billing/confirm').send({ sessionId: 'cs_test_sub' });
    expect(again.status).toBe(200);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM companies WHERE id <> 1');
    expect(rows[0].n).toBe(1);
  });

  it('won’t confirm someone else’s checkout or an unfinished one', async () => {
    stripeReturns(completed({ metadata: { ...completed().metadata, user_id: '999' } }));
    const buyer = await signIn('owner@acme.test');
    expect((await buyer.post('/api/billing/confirm').send({ sessionId: 'x' })).status).toBe(404);
    stripeReturns(completed({ status: 'open' }));
    expect((await buyer.post('/api/billing/confirm').send({ sessionId: 'x' })).status).toBe(409);
  });
});

describe('a workspace’s subscription', () => {
  async function workspaceManager() {
    stripeReturns(completed());
    const buyer = await signIn('owner@acme.test');
    await buyer.post('/api/billing/confirm').send({ sessionId: 'cs_test_sub' });
    vi.unstubAllGlobals();
    return buyer;
  }

  it('locks the workspace when Stripe says the subscription ended', async () => {
    const buyer = await workspaceManager();
    const res = await webhook({
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_123',
          status: 'canceled',
          customer: 'cus_123',
          cancel_at_period_end: false,
          trial_end: null,
          metadata: {},
        },
      },
    });
    expect(res.status).toBe(200);
    expect((await buyer.get('/api/accounts')).status).toBe(402);
    const billing = await buyer.get('/api/billing');
    expect(billing.status).toBe(200);
    expect(billing.body.company.status).toBe('canceled');
  });

  it('cancels at the end of the period, and takes that back', async () => {
    const buyer = await workspaceManager();
    const sub = completed().subscription;
    const fetch = stripeReturns({ ...sub, cancel_at_period_end: true });
    const res = await buyer.post('/api/billing/cancel');
    expect(res.status).toBe(200);
    expect(res.body.company.cancelAtPeriodEnd).toBe(true);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.stripe.com/v1/subscriptions/sub_123');
    expect(String(init.body)).toBe('cancel_at_period_end=true');

    stripeReturns({ ...sub, cancel_at_period_end: false });
    expect((await buyer.post('/api/billing/resume')).body.company.cancelAtPeriodEnd).toBe(false);
  });

  it('holds the team to the plan’s seats', async () => {
    const buyer = await workspaceManager();
    const invite = (n: number) =>
      buyer
        .post('/api/users')
        .send({ name: `Tech ${n}`, email: `tech${n}@acme.test`, role: 'technician' });
    expect((await invite(1)).status).toBe(201);
    expect((await invite(2)).status).toBe(201);
    const full = await invite(3);
    expect(full.status).toBe(409);
    expect(full.body.error).toMatch(/Lyra Starter includes 3 team members/);
  });

  it('has no subscription to cancel in the demo workspace', async () => {
    const manager = await loginAs(app, 'manager');
    expect((await manager.post('/api/billing/cancel')).status).toBe(409);
    expect((await manager.get('/api/billing')).body.company.plan).toBe('demo');
  });
});
