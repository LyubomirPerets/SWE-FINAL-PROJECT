import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { PortalSummary } from '../src/types/portal';
import type { Quote } from '../src/types/quotes';

const user = (role: User['role']): User => ({
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role,
  emailVerified: true,
  createdAt: '2026-11-20T00:00:00.000Z',
});

function quote(over: Partial<Quote>): Quote {
  return {
    id: 7,
    number: 'Q-0007',
    customerId: null,
    accountId: 3,
    recipientName: 'Jane Doe',
    serviceType: 'painting_exterior',
    title: 'Full exterior repaint',
    notes: null,
    status: 'sent',
    totalCents: 488_500,
    validUntil: '2027-01-03',
    sentAt: '2026-12-04T15:00:00.000Z',
    decidedAt: null,
    jobId: null,
    createdAt: '2026-12-03T15:00:00.000Z',
    updatedAt: '2026-12-04T15:00:00.000Z',
    lines: [
      {
        id: 1,
        description: 'Siding and trim',
        quantity: 1,
        unitPriceCents: 406_000,
        amountCents: 406_000,
      },
      {
        id: 2,
        description: 'Labor (hours)',
        quantity: 7.5,
        unitPriceCents: 11_000,
        amountCents: 82_500,
      },
    ],
    ...over,
  };
}

async function signIn(context: BrowserContext, u: User) {
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user: u } }));
}

async function office(context: BrowserContext) {
  await signIn(context, user('associate'));
  const server = {
    quotes: [quote({}), quote({ id: 8, number: 'Q-0008', status: 'accepted', title: 'Old job' })],
    posted: [] as { url: string; body: unknown }[],
  };
  await context.route('**/api/accounts', (r) =>
    r.fulfill({ json: { accounts: [{ id: 3, name: 'Jane Doe' }] } }),
  );
  await context.route('**/api/customers', (r) =>
    r.fulfill({
      json: {
        customers: [
          { id: 12, firstName: 'Lee', lastName: 'Lead', status: 'lead', service: 'plumbing' },
          { id: 13, firstName: 'Gone', lastName: 'Away', status: 'lost', service: 'plumbing' },
        ],
      },
    }),
  );
  await context.route('**/api/jobs/technicians', (r) =>
    r.fulfill({ json: { technicians: [{ id: 5, name: 'Sam Rivera' }] } }),
  );
  await context.route(
    (url) => url.pathname.startsWith('/api/quotes'),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'GET') return route.fulfill({ json: { quotes: server.quotes } });
      const body = req.postDataJSON() as Record<string, unknown>;
      server.posted.push({ url: `${req.method()} ${path}`, body });
      if (path === '/api/quotes') {
        const created = quote({
          id: 9,
          number: 'Q-0009',
          accountId: null,
          customerId: 12,
          recipientName: 'Lee Lead',
          serviceType: 'plumbing',
          title: body.title as string,
          status: 'draft',
          totalCents: 35_000,
          lines: [
            {
              id: 3,
              description: 'Water heater',
              quantity: 1,
              unitPriceCents: 25_000,
              amountCents: 25_000,
            },
            {
              id: 4,
              description: 'Labor',
              quantity: 2,
              unitPriceCents: 5_000,
              amountCents: 10_000,
            },
          ],
        });
        server.quotes.unshift(created);
        return route.fulfill({ status: 201, json: { quote: created } });
      }
      const id = Number(path.split('/')[3]);
      const i = server.quotes.findIndex((q) => q.id === id);
      if (path.endsWith('/accept')) {
        server.quotes[i] = { ...server.quotes[i]!, status: 'accepted', jobId: 40 };
        return route.fulfill({
          json: { quote: server.quotes[i], job: { id: 40, scheduledAt: body.scheduledAt } },
        });
      }
      if (path.endsWith('/email')) {
        server.quotes[i] = { ...server.quotes[i]!, status: 'sent' };
        return route.fulfill({
          json: { quote: server.quotes[i], sentTo: ['jane@example.com', 'john@example.com'] },
        });
      }
      return route.fulfill({ status: 500, json: { error: 'unexpected' } });
    },
  );
  return server;
}

test('the office writes a quote with a live total', async ({ page, context }) => {
  const server = await office(context);
  await page.goto('/quotes');
  await expect(page.getByText('$4,885.00').first()).toBeVisible();
  // Open quotes only by default: the accepted one is hidden until "All quotes".
  await expect(page.getByRole('button', { name: 'Old job' })).toHaveCount(0);

  await page.getByRole('button', { name: 'New quote' }).click();
  const recipient = page.getByLabel('For', { exact: true });
  // Lost leads aren't offered.
  await expect(recipient.locator('option', { hasText: 'Gone Away' })).toHaveCount(0);
  await recipient.selectOption({ label: 'Lee Lead' });
  await expect(page.getByLabel('Trade')).toHaveValue('plumbing');
  await page.getByLabel('Title').fill('Water heater swap');
  await page.getByLabel('Line 1 description').fill('Water heater');
  await page.getByLabel('Line 1 unit price').fill('$250');
  await page.getByRole('button', { name: 'Add line' }).click();
  await page.getByLabel('Line 2 description').fill('Labor');
  await page.getByLabel('Line 2 quantity').fill('2');
  await page.getByLabel('Line 2 unit price').fill('50');
  await expect(page.locator('.quote-lines-edit tfoot')).toContainText('$350.00');
  await page.getByRole('button', { name: 'Save draft' }).click();

  await expect(page.getByRole('status')).toContainText('Saved Q-0009 as a draft.');
  expect(server.posted[0]).toEqual({
    url: 'POST /api/quotes',
    body: {
      customerId: 12,
      serviceType: 'plumbing',
      title: 'Water heater swap',
      notes: '',
      validUntil: '',
      lines: [
        { description: 'Water heater', quantity: '1', unitPrice: '$250' },
        { description: 'Labor', quantity: '2', unitPrice: '50' },
      ],
    },
  });
  await expect(page.getByRole('region', { name: /Q-0009/ })).toContainText('Mark as sent');
});

test('accepting an account’s quote can book the visit', async ({ page, context }) => {
  const server = await office(context);
  await page.goto('/quotes');
  await page.getByRole('button', { name: 'Full exterior repaint' }).click();
  const detail = page.getByRole('region', { name: /Q-0007/ });
  await expect(detail).toContainText('Labor (hours)');
  await detail.getByRole('button', { name: 'Customer accepted' }).click();
  await detail.getByLabel('Visit time').fill('2026-12-21T09:00');
  await detail.getByLabel('Technician').selectOption({ label: 'Sam Rivera' });
  await detail.getByRole('button', { name: 'Accept and book' }).click();
  await expect(page.getByRole('status')).toContainText('Q-0007 accepted. The visit is booked');
  expect(server.posted[0]!.url).toBe('POST /api/quotes/7/accept');
  expect(server.posted[0]!.body).toMatchObject({ assignedTo: 5 });
  await expect(detail).toContainText('Visit booked');
});

test('technicians don’t get Quotes', async ({ page, context }) => {
  await signIn(context, user('technician'));
  await context.route('**/api/jobs**', (r) => r.fulfill({ json: { jobs: [] } }));
  await page.goto('/jobs');
  await expect(page.getByRole('link', { name: 'Quotes' })).toHaveCount(0);
});

test('a customer accepts a quote in the portal', async ({ page, context }) => {
  await signIn(context, { ...user('customer'), name: 'Jane Doe' });
  const portal: PortalSummary = {
    emailVerified: true,
    accounts: [{ id: 3, name: 'Jane Doe', isBusiness: false, address: null, services: [] }],
    visits: [],
    requests: [],
    leads: [],
    invoices: [],
    quotes: [quote({})],
    history: null,
    paymentsEnabled: false,
  };
  let answered = '';
  await context.route('**/api/portal', (r) => r.fulfill({ json: portal }));
  await context.route('**/api/portal/quotes/7/*', (r) => {
    answered = r.request().url();
    portal.quotes = [quote({ status: 'accepted' })];
    return r.fulfill({ json: { quote: portal.quotes[0] } });
  });
  await page.goto('/portal');
  const quotes = page.getByRole('region', { name: 'Quotes' });
  await expect(quotes).toContainText('Full exterior repaint · $4,885.00');
  await quotes.getByText('See what’s included').click();
  await expect(quotes).toContainText('Siding and trim');
  await quotes.getByRole('button', { name: 'Accept Q-0007' }).click();
  await page.getByRole('button', { name: 'Accept quote' }).click();
  await expect(page.getByRole('status')).toContainText('We’ve got your yes on Q-0007');
  expect(answered).toMatch(/\/api\/portal\/quotes\/7\/accept$/);
  await expect(quotes.getByRole('button', { name: 'Accept Q-0007' })).toHaveCount(0);
  await expect(quotes).toContainText('Accepted');
});

test('the office emails a quote to the customer', async ({ page, context }) => {
  const server = await office(context);
  await page.goto('/quotes');
  await page.getByRole('button', { name: 'Full exterior repaint' }).click();
  const detail = page.getByRole('region', { name: /Q-0007/ });
  await detail.getByRole('button', { name: 'Email again' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Q-0007 emailed to jane@example.com, john@example.com.',
  );
  expect(server.posted[0]!.url).toBe('POST /api/quotes/7/email');
});

test('a lead accepting a quote on Quotes goes straight to booking, which converts them', async ({
  page,
  context,
}) => {
  const server = await office(context);
  server.quotes = [
    quote({
      id: 10,
      number: 'Q-0010',
      accountId: null,
      customerId: 12,
      recipientName: 'Lee Lead',
      serviceType: 'plumbing',
      title: 'Water heater swap',
    }),
  ];
  const calls: string[] = [];
  await context.route('**/api/customers/12', (r) => {
    calls.push(`PATCH ${JSON.stringify(r.request().postDataJSON())}`);
    return r.fulfill({ json: { customer: { id: 12, status: 'opportunity' } } });
  });
  await context.route('**/api/customers/12/convert', (r) => {
    calls.push('convert');
    return r.fulfill({
      json: {
        customer: { id: 12, firstName: 'Lee', lastName: 'Lead', status: 'converted' },
        account: { id: 44, name: 'Lee Lead' },
      },
    });
  });
  await context.route('**/api/jobs', (r) => {
    calls.push(`job ${JSON.stringify(r.request().postDataJSON())}`);
    const body = r.request().postDataJSON() as { scheduledAt: string };
    return r.fulfill({ status: 201, json: { job: { id: 50, scheduledAt: body.scheduledAt } } });
  });

  await page.goto('/quotes');
  await page.getByRole('button', { name: 'Water heater swap' }).click();
  await page.getByRole('button', { name: 'Customer accepted' }).click();

  const form = page.getByRole('form', { name: /^Schedule the job for Q-0010/ });
  await expect(form).toContainText('Lee Lead accepted.');
  await form.getByLabel('Visit time').fill('2026-12-15T10:00');
  await form.getByLabel('Technician', { exact: true }).selectOption('Sam Rivera');
  await form.getByRole('button', { name: 'Convert and schedule' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Convert and schedule' }).click();

  await expect(page.getByRole('status')).toContainText(
    'Lee Lead is now an account. The visit is booked for',
  );
  await expect(page.getByRole('link', { name: 'Open the account' })).toHaveAttribute(
    'href',
    '/accounts/44',
  );
  // A plain lead is qualified on the way: only opportunities convert.
  expect(calls).toEqual([
    'PATCH {"status":"opportunity"}',
    'convert',
    `job ${JSON.stringify({
      accountId: 44,
      serviceType: 'plumbing',
      scheduledAt: new Date('2026-12-15T10:00').toISOString(),
      assignedTo: 5,
      notes: 'From quote Q-0010: Water heater swap',
    })}`,
  ]);
});
