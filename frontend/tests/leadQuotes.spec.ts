import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { Customer } from '../src/types/customer';
import type { Quote } from '../src/types/quotes';

const associate: User = {
  id: 1,
  name: 'Jane',
  email: 'j@example.com',
  role: 'associate',
  createdAt: '2026-09-01T00:00:00.000Z',
};

function customer(over: Partial<Customer>): Customer {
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
    followUpDate: null,
    notes: null,
    createdBy: 1,
    accountId: null,
    convertedAt: null,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...over,
  } as Customer;
}

function quote(over: Partial<Quote>): Quote {
  return {
    id: 7,
    number: 'Q-0007',
    customerId: 1,
    accountId: null,
    recipientName: 'Dana Whitfield',
    serviceType: 'hvac',
    title: 'Furnace tune-up',
    notes: null,
    status: 'draft',
    totalCents: 18_000,
    validUntil: null,
    sentAt: null,
    decidedAt: null,
    jobId: null,
    createdAt: '2026-12-03T15:00:00.000Z',
    updatedAt: '2026-12-03T15:00:00.000Z',
    lines: [
      { id: 1, description: 'Tune-up', quantity: 1, unitPriceCents: 18_000, amountCents: 18_000 },
    ],
    ...over,
  };
}

async function fakeBackend(context: BrowserContext) {
  const server = {
    customers: [
      customer({}),
      customer({ id: 2, firstName: 'Luis', lastName: 'Ortega', status: 'lead' }),
    ],
    quotes: [quote({})],
    asked: [] as string[],
    posted: [] as { path: string; body: unknown }[],
  };
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user: associate } }));
  await context.route(
    (url) => url.pathname.startsWith('/api/customers'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: { customers: server.customers } });
      const id = Number(new URL(req.url()).pathname.split('/')[3]);
      const i = server.customers.findIndex((c) => c.id === id);
      server.customers[i] = { ...server.customers[i]!, ...(req.postDataJSON() as object) };
      return route.fulfill({ json: { customer: server.customers[i] } });
    },
  );
  await context.route(
    (url) => url.pathname.startsWith('/api/quotes'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (req.method() === 'GET') {
        server.asked.push(url.search);
        const id = Number(url.searchParams.get('customerId'));
        return route.fulfill({
          json: { quotes: server.quotes.filter((q) => q.customerId === id) },
        });
      }
      const body = req.postDataJSON() as Record<string, unknown> | null;
      server.posted.push({ path: url.pathname, body });
      if (url.pathname === '/api/quotes') {
        const created = quote({
          id: 9,
          number: 'Q-0009',
          customerId: body!.customerId as number,
          title: body!.title as string,
          totalCents: 45_000,
          lines: [
            {
              id: 2,
              description: 'New thermostat',
              quantity: 1,
              unitPriceCents: 45_000,
              amountCents: 45_000,
            },
          ],
        });
        server.quotes.unshift(created);
        return route.fulfill({ status: 201, json: { quote: created } });
      }
      if (url.pathname.endsWith('/email')) {
        const id = Number(url.pathname.split('/')[3]);
        const i = server.quotes.findIndex((q) => q.id === id);
        server.quotes[i] = { ...server.quotes[i]!, status: 'sent' };
        return route.fulfill({ json: { quote: server.quotes[i], sentTo: ['dana@example.com'] } });
      }
      return route.fulfill({ status: 500, json: { error: 'unexpected' } });
    },
  );
  return server;
}

test('an open opportunity lists its quotes and writes a new one in place', async ({
  page,
  context,
}) => {
  const server = await fakeBackend(context);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Open Dana Whitfield' }).click();

  const quotes = page.getByRole('region', { name: 'Quotes for Dana Whitfield', exact: true });
  await expect(page.getByRole('heading', { name: 'Quotes for Dana Whitfield' })).toBeVisible();
  const quoteRows = quotes.getByRole('region', { name: 'Quote list' }).locator('tbody tr');
  await expect(quoteRows).toHaveCount(1);
  await expect(quoteRows.first()).toContainText('Furnace tune-up');
  // Only this opportunity's quotes are fetched (dev Strict Mode may ask twice).
  expect(new Set(server.asked)).toEqual(new Set(['?customerId=1']));

  await page.getByRole('button', { name: 'New quote' }).click();
  // Written for this opportunity, in their trade.
  await expect(page.getByLabel('For', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('For', { exact: true })).toHaveValue('lead:1');
  await expect(page.getByLabel('Trade', { exact: true }).last()).toHaveValue('hvac');
  await page.getByLabel('Title').fill('Smart thermostat install');
  await page.getByLabel('Line 1 description').fill('New thermostat');
  await page.getByLabel('Line 1 unit price').fill('450');
  await page.getByRole('button', { name: 'Save draft' }).click();

  await expect(
    page.getByRole('status').filter({ hasText: 'Saved Q-0009 as a draft.' }),
  ).toBeVisible();
  expect(server.posted[0]).toMatchObject({
    path: '/api/quotes',
    body: { customerId: 1, serviceType: 'hvac', title: 'Smart thermostat install' },
  });
  await expect(quoteRows).toHaveCount(2);
  // Still on Leads, with the new quote open and ready to send.
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole('button', { name: 'Email to customer' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Q-0009 emailed to dana@example.com.' }),
  ).toBeVisible();
  await expect(quoteRows.first()).toContainText('Sent');
});

test('qualifying a lead shows its quotes section right away', async ({ page, context }) => {
  await fakeBackend(context);
  await page.goto('/dashboard');
  await page.getByRole('button', { name: 'Open Luis Ortega' }).click();
  // A plain lead has no quotes section.
  await expect(page.getByRole('heading', { name: 'Quotes for Luis Ortega' })).toHaveCount(0);

  await page.getByLabel('Stage', { exact: true }).selectOption('opportunity');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'Quotes for Luis Ortega' })).toBeVisible();
  await expect(page.getByText('No quotes yet. Write one with “New quote”.')).toBeVisible();
});
