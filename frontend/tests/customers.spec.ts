import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { Customer } from '../src/types/customer';

function makeCustomer(over: Partial<Customer>): Customer {
  return {
    id: 1,
    firstName: 'Dana',
    lastName: 'Whitfield',
    email: 'dana@example.com',
    phone: '555-0101',
    address: '14 Maple Ave',
    service: 'hvac',
    status: 'opportunity',
    preferredContact: 'text',
    followUpDate: '2027-04-01',
    notes: null,
    createdBy: 1,
    accountId: null,
    convertedAt: null,
    lostAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  };
}

// Deletes and conversions ask first in an in-page dialog (components/ConfirmProvider.tsx).
async function answerConfirm(page: Page, ok: boolean) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole('button', { name: ok ? /^(Delete|Convert to account)$/ : 'Cancel' })
    .click();
  await expect(dialog).toBeHidden();
}

// A tiny in-memory stand-in for the backend: auth/me plus customer CRUD.
async function fakeBackend(context: BrowserContext, role: User['role'] = 'associate') {
  const server = {
    customers: [
      makeCustomer({}),
      makeCustomer({
        id: 2,
        firstName: 'Luis',
        lastName: 'Ortega',
        email: null,
        phone: '555-0102',
        service: 'garage_door',
        status: 'lead',
        address: '820 Oak Ridge Dr',
        followUpDate: null,
      }),
    ],
    requests: [] as { method: string; path: string; body: unknown }[],
    listStatus: 200,
    deleteStatus: 204,
  };
  const user: User = { id: 1, name: 'Jane', email: 'j@example.com', role, createdAt: '' };
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user } }));
  // Match on the path: a glob like **/api/customers** would also catch Vite's /src/api/customers.ts.
  await context.route(
    (url) => url.pathname.startsWith('/api/customers'),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const id = Number(path.split('/')[3]);
      const body = req.postDataJSON() as Record<string, string> | null;
      server.requests.push({ method: req.method(), path, body });
      if (req.method() === 'GET') {
        return server.listStatus === 200
          ? route.fulfill({ json: { customers: server.customers } })
          : route.fulfill({ status: server.listStatus, json: { error: 'Customers unavailable' } });
      }
      if (req.method() === 'POST' && path.endsWith('/convert')) {
        const i = server.customers.findIndex((c) => c.id === id);
        server.customers[i] = { ...server.customers[i]!, status: 'converted', accountId: 42 };
        return route.fulfill({
          status: 201,
          json: { customer: server.customers[i], account: { id: 42, name: 'Dana Whitfield' } },
        });
      }
      if (req.method() === 'POST') {
        if (!body?.email && !body?.phone)
          return route.fulfill({
            status: 400,
            json: { error: 'Validation failed', details: { phone: ['Need email or phone'] } },
          });
        const created = makeCustomer({
          ...body,
          id: 3,
          email: body.email || null,
          followUpDate: body.followUpDate || null,
        } as Partial<Customer>);
        server.customers = [created, ...server.customers];
        return route.fulfill({ status: 201, json: { customer: created } });
      }
      if (req.method() === 'PATCH') {
        const i = server.customers.findIndex((c) => c.id === id);
        server.customers[i] = { ...server.customers[i], ...(body as Partial<Customer>) };
        return route.fulfill({ json: { customer: server.customers[i] } });
      }
      if (server.deleteStatus !== 204) {
        return route.fulfill({
          status: server.deleteStatus,
          json: { error: 'Could not delete customer' },
        });
      }
      server.customers = server.customers.filter((c) => c.id !== id);
      return route.fulfill({ status: 204 });
    },
  );
  return server;
}

test('lists leads from the API and filters them', async ({ page, context }) => {
  await fakeBackend(context);
  await page.goto('/dashboard');
  await expect(page).toHaveTitle('Leads | Lyra');
  await expect(page.getByRole('button', { name: /^Signed in as/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Leads', exact: true })).toBeVisible();
  await expect(page.getByText('2 total')).toBeVisible();
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('HVAC');
  await expect(rows.first()).toContainText('Opportunity');

  await page.getByLabel('Filter by service').selectOption('garage_door');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Luis Ortega');

  await page.getByLabel('Filter by service').selectOption('');
  await page.getByLabel('Search customers').fill('dana@');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Dana Whitfield');
});

test('adds a lead, requiring an email or phone first', async ({ page, context }) => {
  const server = await fakeBackend(context);
  await page.goto('/dashboard');
  await page.getByLabel('Search customers').fill('Luis');
  await page.getByLabel('Filter by service').selectOption('garage_door');
  await page.getByRole('button', { name: 'Add lead' }).click();
  await page.getByLabel('First name').fill('Pat');
  await page.getByLabel('Last name').fill('Homeowner');
  await page.getByRole('button', { name: 'Add lead' }).last().click();
  await expect(page.getByText('Add an email or phone number')).toBeVisible();
  expect(server.requests.filter((r) => r.method === 'POST')).toHaveLength(0);

  await page.getByLabel('Phone').fill('555-0199');
  await page.getByLabel('Trade', { exact: true }).selectOption('plumbing');
  await page.getByRole('button', { name: 'Add lead' }).last().click();
  await expect(page.getByRole('status')).toHaveText('Pat Homeowner added.');
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.getByLabel('Search customers')).toHaveValue('');
  await expect(page.getByLabel('Filter by service')).toHaveValue('');
  const post = server.requests.find((r) => r.method === 'POST');
  expect(post?.body).toMatchObject({
    firstName: 'Pat',
    lastName: 'Homeowner',
    phone: '555-0199',
    email: '',
    service: 'plumbing',
    status: 'lead',
  });
  await page.reload();
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await expect(page.locator('tbody tr').first()).toContainText('Pat Homeowner');
});

test('edits and deletes a customer', async ({ page, context }) => {
  const server = await fakeBackend(context);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Open Dana Whitfield' }).click();
  await expect(page.getByLabel('Email')).toHaveValue('dana@example.com');
  await page.getByLabel('Stage', { exact: true }).selectOption('lead');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status')).toHaveText('Dana Whitfield updated.');
  expect(server.requests.find((r) => r.method === 'PATCH')?.path).toBe('/api/customers/1');

  await page.getByRole('button', { name: 'Open Dana Whitfield' }).click();
  await page.getByRole('button', { name: 'Delete Dana Whitfield' }).click();
  await answerConfirm(page, true);
  await expect(page.getByRole('status')).toHaveText('Dana Whitfield deleted.');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody')).not.toContainText('Dana Whitfield');
});

test('qualifies a lead from its form, then converts the opportunity into an account', async ({
  page,
  context,
}) => {
  const server = await fakeBackend(context);
  await page.goto('/dashboard');
  const pipeline = page.getByRole('group', { name: 'Pipeline stages' });
  await expect(pipeline.getByRole('button', { name: /^1\s*Leads/ })).toBeVisible();
  await expect(pipeline.getByRole('button', { name: /^1\s*Opportunities/ })).toBeVisible();

  // Leads are qualified from the Stage field in their form, not a row button.
  await page.getByRole('button', { name: 'Open Luis Ortega' }).click();
  await page.getByLabel('Stage', { exact: true }).selectOption('opportunity');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status')).toHaveText('Luis Ortega is now an opportunity.');
  expect(server.requests.find((r) => r.method === 'PATCH')?.body).toMatchObject({
    status: 'opportunity',
  });
  // The page stays on Leads, switched to the Opportunities view.
  await expect(page).toHaveURL(/\/dashboard$/);
  const opportunities = pipeline.getByRole('button', { name: /^2\s*Opportunities/ });
  await expect(opportunities).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Filter by stage')).toHaveValue('opportunity');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(page.locator('tbody tr', { hasText: 'Luis Ortega' })).toHaveClass(
    'is-just-qualified',
  );
  // Luis stays open, now as an opportunity that can be converted from the form.
  const form = page.getByRole('form', { name: 'Opportunity: Luis Ortega' });
  await expect(form.getByLabel('Stage', { exact: true })).toHaveValue('opportunity');
  await expect(form.getByRole('button', { name: 'Convert to account' })).toBeVisible();
  await form.getByRole('button', { name: 'Cancel' }).click();

  // Back to every stage, so Dana stays listed once she's converted.
  await opportunities.click();
  await expect(page.locator('tbody tr')).toHaveCount(2);

  await page.getByRole('button', { name: 'Convert Dana Whitfield' }).click();
  await answerConfirm(page, false);
  expect(server.requests.filter((r) => r.path.endsWith('/convert'))).toHaveLength(0);

  await page.getByRole('button', { name: 'Convert Dana Whitfield' }).click();
  await answerConfirm(page, true);
  await expect(page.getByRole('status')).toContainText('Dana Whitfield is now an account.');
  await expect(
    page.getByRole('status').getByRole('link', { name: 'Open the account' }),
  ).toHaveAttribute('href', '/accounts/42');
  const dana = page.locator('tbody tr', { hasText: 'Dana Whitfield' });
  await expect(dana).toContainText('Converted');
  await expect(dana.getByRole('link', { name: 'View account' })).toHaveAttribute(
    'href',
    '/accounts/42',
  );
  await expect(dana.getByRole('button', { name: /^Convert/ })).toHaveCount(0);

  // A converted customer's stage can't be edited.
  await page.getByRole('button', { name: 'Open Dana Whitfield' }).click();
  await expect(page.getByLabel('Stage', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Converted to an account')).toBeVisible();
});

test('qualifying a lead turns to the page of opportunities that holds it', async ({
  page,
  context,
}) => {
  const server = await fakeBackend(context);
  // 30 opportunities listed ahead of Luis, so he lands on the second page once qualified.
  server.customers = [
    ...Array.from({ length: 30 }, (_, i) =>
      makeCustomer({ id: 100 + i, firstName: 'Opp', lastName: `Number ${i}` }),
    ),
    ...server.customers,
  ];
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Page 2' }).click();
  await page.getByRole('button', { name: 'Open Luis Ortega' }).click();
  await page.getByLabel('Stage', { exact: true }).selectOption('opportunity');
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByRole('status')).toHaveText('Luis Ortega is now an opportunity.');
  const pages = page.getByRole('navigation', { name: 'Pages of leads' });
  await expect(pages.getByText('Showing 26–32 of 32 leads')).toBeVisible();
  await expect(page.locator('tbody tr', { hasText: 'Luis Ortega' })).toHaveClass(
    'is-just-qualified',
  );
  await expect(page.getByRole('form', { name: 'Opportunity: Luis Ortega' })).toBeVisible();
});

test('a just-qualified opportunity converts from its open form', async ({ page, context }) => {
  const server = await fakeBackend(context);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Open Luis Ortega' }).click();
  await page.getByLabel('Stage', { exact: true }).selectOption('opportunity');
  await page.getByRole('button', { name: 'Save changes' }).click();

  const form = page.getByRole('form', { name: 'Opportunity: Luis Ortega' });
  await form.getByRole('button', { name: 'Convert to account' }).click();
  await answerConfirm(page, true);
  await expect(page.getByRole('status')).toContainText('Luis Ortega is now an account.');
  expect(server.requests.filter((r) => r.path.endsWith('/convert'))).toHaveLength(1);
  await expect(form).toBeHidden();
});

test('technicians get a read-only list', async ({ page, context }) => {
  await fakeBackend(context, 'technician');
  await page.goto('/dashboard');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Add lead' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Edit|Qualify|Convert)/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
});

test('old customer links open the customer dashboard', async ({ page, context }) => {
  await fakeBackend(context);
  await page.goto('/customers');
  await expect(page).toHaveURL('/dashboard');
  await expect(page.locator('tbody tr')).toHaveCount(2);
});

test('deleting from the list supports cancel, failure, and retry', async ({ page, context }) => {
  const server = await fakeBackend(context, 'manager');
  await page.goto('/dashboard');
  // Delete lives in the lead's form, not on the row.
  await page.getByRole('button', { name: 'Open Dana Whitfield' }).click();
  const remove = page.getByRole('button', { name: 'Delete Dana Whitfield' });
  await remove.click();
  await answerConfirm(page, false);
  await expect(page.locator('tbody tr')).toHaveCount(2);
  expect(server.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);

  server.deleteStatus = 500;
  await remove.click();
  await answerConfirm(page, true);
  await expect(
    page.getByRole('alert').filter({ hasText: 'Could not delete customer' }),
  ).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await expect(remove).toBeEnabled();

  server.deleteStatus = 204;
  await remove.click();
  await answerConfirm(page, true);
  await expect(page.getByRole('status')).toHaveText('Dana Whitfield deleted.');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('pending deletion disables customer mutations until the server confirms', async ({
  page,
  context,
}) => {
  await fakeBackend(context);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route('**/api/customers/1', async (route) => {
    attempts += 1;
    await gate;
    await route.fulfill({ status: 204 });
  });
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Open Dana Whitfield' }).click();
  const remove = page.getByRole('button', { name: 'Delete Dana Whitfield' });
  await remove.click();
  await answerConfirm(page, true);
  await expect(remove).toBeDisabled();
  await expect(remove).toHaveText('Deleting…');
  await expect(page.getByRole('button', { name: 'Add lead' })).toBeDisabled();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  expect(attempts).toBe(1);
  release();
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Add lead' })).toBeEnabled();
});

test('empty and unavailable customer lists have useful states', async ({ page, context }) => {
  const server = await fakeBackend(context);
  server.listStatus = 503;
  server.customers = [];
  await page.goto('/dashboard');
  await expect(page.getByRole('alert')).toContainText('Customers unavailable');
  await expect(page.getByRole('button', { name: 'Add lead' })).toBeDisabled();
  server.listStatus = 200;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('heading', { name: 'No leads yet' })).toBeVisible();
  await expect(page.getByText('0 total')).toBeVisible();
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByRole('form', { name: 'New lead' })).toBeVisible();
});

test('leads page and lead form fit a mobile viewport', async ({ page, context }) => {
  await fakeBackend(context);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/dashboard');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByRole('button', { name: 'Add lead' }).click();
  await expect(page.getByLabel('First name')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('phone numbers dial, and the lead table fits a laptop without side-scrolling', async ({
  page,
  context,
}) => {
  await fakeBackend(context);
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/dashboard');
  await expect(page.getByRole('link', { name: 'Call Dana Whitfield at 555-0101' })).toHaveAttribute(
    'href',
    'tel:5550101',
  );
  await expect(page.getByRole('button', { name: 'Open Dana Whitfield' })).toHaveText('Open');
  const list = page.getByRole('region', { name: 'Lead list' });
  expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('signed-out visitors are sent to login', async ({ page, context }) => {
  await context.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 401, json: { error: 'Authentication required' } }),
  );
  await page.goto('/customers');
  await expect(page).toHaveURL(/\/login\?next=%2Fcustomers/);
});

/** A local YYYY-MM-DD, `days` from today. */
function day(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('shows follow-ups that are due and pushes one out a week', async ({ page, context }) => {
  const server = await fakeBackend(context);
  server.customers[0]!.followUpDate = day(0); // Dana: today
  server.customers[1]!.followUpDate = day(-3); // Luis: overdue
  server.customers.push(
    makeCustomer({ id: 7, firstName: 'Lou', lastName: 'Later', followUpDate: day(5) }),
    makeCustomer({
      id: 8,
      firstName: 'Gone',
      lastName: 'Away',
      status: 'lost',
      followUpDate: day(-9),
    }),
  );
  await page.goto('/dashboard');

  await expect(page.getByText('2 follow-ups due: 1 overdue, 1 today')).toBeVisible();
  await page.getByRole('button', { name: 'Show follow-ups due' }).click();
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(2);
  // Longest-waiting first; lost leads and future dates are left out.
  await expect(rows.nth(0)).toContainText('Luis Ortega');
  await expect(rows.nth(0)).toContainText('Overdue');
  await expect(rows.nth(1)).toContainText('Today');

  await page.getByRole('button', { name: 'Follow up with Luis Ortega in a week instead' }).click();
  await expect(page.getByRole('status')).toContainText('Next follow-up with Luis Ortega');
  expect(server.requests.find((r) => r.method === 'PATCH')?.body).toEqual({
    followUpDate: day(7),
  });
  await expect(rows).toHaveCount(1);
  await expect(page.getByText('1 follow-up due: all for today')).toBeVisible();
});

test('office staff can download the leads as CSV; technicians can’t', async ({ page, context }) => {
  await fakeBackend(context);
  await page.goto('/dashboard');
  await expect(page.getByRole('link', { name: 'Export CSV' })).toHaveAttribute(
    'href',
    '/api/exports/leads.csv',
  );
});

test('technicians get no export link', async ({ page, context }) => {
  await fakeBackend(context, 'technician');
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: 'Leads' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Export CSV' })).toHaveCount(0);
});

test('lead rows have no Text or Qualify buttons', async ({ page, context }) => {
  await fakeBackend(context);
  await page.goto('/dashboard');
  const luis = page.locator('tbody tr', { hasText: 'Luis Ortega' });
  await expect(luis.getByRole('button', { name: 'Open Luis Ortega' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Text|Qualify) / })).toHaveCount(0);
  // Opportunities still convert from the row.
  await expect(page.getByRole('button', { name: 'Convert Dana Whitfield' })).toBeVisible();
});
