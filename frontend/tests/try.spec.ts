import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { Company, User } from '../src/types/auth';

const plans = {
  plans: [
    { id: 'starter', name: 'Lyra Starter', monthlyCents: 1900, seats: 3, blurb: 'Small.' },
    { id: 'team', name: 'Lyra Team', monthlyCents: 4900, seats: 10, blurb: 'Medium.' },
    { id: 'business', name: 'Lyra Business', monthlyCents: 9900, seats: null, blurb: 'Big.' },
  ],
  features: ['Leads, accounts, quotes and jobs'],
  trialDays: 14,
};

const customer: User = {
  id: 7,
  name: 'Ana Owner',
  email: 'ana@acme.test',
  role: 'customer',
  emailVerified: true,
  createdAt: '2026-12-01T00:00:00.000Z',
};

const acme: Company = {
  id: 2,
  name: 'Acme Heating',
  plan: 'starter',
  status: 'trialing',
  trialEndsAt: '2026-12-22T00:00:00.000Z',
  currentPeriodEnd: '2026-12-22T00:00:00.000Z',
  cancelAtPeriodEnd: false,
  seatsUsed: 1,
  seatLimit: 3,
};

async function mockApi(context: BrowserContext, me: { user: User; company: Company } | null) {
  if (me) {
    await context.addCookies([
      { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
    ]);
  }
  await context.route('**/api/auth/me', (route) =>
    me
      ? route.fulfill({ json: me })
      : route.fulfill({ status: 401, json: { error: 'Authentication required' } }),
  );
  await context.route('**/api/billing/plans', (route) => route.fulfill({ json: plans }));
}

test('shows the plans and sends a visitor to sign up first', async ({ page, context }) => {
  await mockApi(context, null);
  await page.goto('/try?plan=starter');
  await expect(page.getByRole('heading', { name: /\$19 a month/ })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Start your Lyra Starter trial' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create your login' })).toHaveAttribute(
    'href',
    '/signup?next=%2Ftry%3Fplan%3Dstarter%23checkout',
  );
  await expect(page.getByRole('row', { name: /Housecall Pro/ })).toBeVisible();
});

test('a signed-in customer names their company and goes to Stripe', async ({ page, context }) => {
  await mockApi(context, { user: customer, company: null as unknown as Company });
  let sent: unknown;
  await context.route('**/api/billing/checkout', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { url: '/stripe-checkout' } });
  });
  await page.goto('/try');
  await page.getByRole('button', { name: 'Choose Business' }).click();
  await page.getByRole('button', { name: 'Start 14-day free trial' }).click();
  await expect(page.getByText('Enter your company’s name')).toBeVisible();
  await page.getByLabel('Company name').fill('Acme Heating');
  await page.getByRole('button', { name: 'Start 14-day free trial' }).click();
  await page.waitForURL('**/stripe-checkout');
  expect(sent).toEqual({ plan: 'business', companyName: 'Acme Heating' });
});

test('staff are told they already have Lyra', async ({ page, context }) => {
  await mockApi(context, { user: { ...customer, role: 'manager' }, company: acme });
  await page.goto('/try');
  await expect(page.getByText('You’re already using Lyra with Acme Heating.')).toBeVisible();
});

test('back from Stripe, the workspace is set up and the way in is shown', async ({
  page,
  context,
}) => {
  let me: { user: User; company: Company | null } = { user: customer, company: null };
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: me }));
  await context.route('**/api/billing/confirm', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ sessionId: 'cs_test_1' });
    me = { user: { ...customer, role: 'manager' }, company: acme };
    await route.fulfill({ json: { user: me.user, companyId: 2 } });
  });
  await page.goto('/try/welcome?session_id=cs_test_1');
  await expect(page.getByRole('heading', { name: 'Welcome to Lyra, Acme Heating' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Invite your team' })).toBeVisible();
});

test('a manager sees their plan and can cancel it', async ({ page, context }) => {
  await mockApi(context, { user: { ...customer, role: 'manager' }, company: acme });
  await context.route('**/api/billing', (route) => route.fulfill({ json: { company: acme } }));
  await context.route('**/api/billing/cancel', (route) =>
    route.fulfill({ json: { company: { ...acme, cancelAtPeriodEnd: true } } }),
  );
  await page.goto('/billing');
  await expect(page.getByText('Lyra Starter · $19 / month')).toBeVisible();
  await expect(page.getByText('1 of 3')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel subscription' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel subscription' }).click();
  await expect(page.getByRole('button', { name: 'Keep my subscription' })).toBeVisible();
});
