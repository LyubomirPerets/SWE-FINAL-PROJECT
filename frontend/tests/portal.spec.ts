import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { PortalSummary, ServiceRequest } from '../src/types/portal';

const jane: User = {
  id: 5,
  name: 'Jane Doe',
  email: 'jane@example.com',
  role: 'customer',
  emailVerified: true,
  createdAt: '2026-11-20T00:00:00.000Z',
};
const manager: User = { ...jane, id: 1, name: 'Morgan Manager', role: 'manager' };

const request: ServiceRequest = {
  id: 30,
  accountId: 3,
  accountName: 'Jane Doe',
  requestedBy: 5,
  requesterName: 'Jane Doe',
  requesterEmail: 'jane@example.com',
  serviceType: 'plumbing',
  preferredDate: '2026-12-22',
  details: 'Leaky faucet',
  status: 'open',
  jobId: null,
  response: null,
  createdAt: '2026-12-03T12:00:00.000Z',
};

async function signIn(context: BrowserContext, user: User) {
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user } }));
}

test('a client sees their visits and requests service', async ({ page, context }) => {
  await signIn(context, jane);
  const portal: PortalSummary = {
    emailVerified: true,
    accounts: [
      { id: 3, name: 'Jane Doe', isBusiness: false, address: '14 Maple Ave', services: ['HVAC'] },
    ],
    visits: [
      {
        id: 1,
        accountId: 3,
        accountName: 'Jane Doe',
        address: '14 Maple Ave',
        serviceType: 'hvac',
        scheduledAt: '2026-12-10T15:00:00.000Z',
        status: 'scheduled',
        technicianName: 'Taylor Tech',
      },
      {
        id: 2,
        accountId: 3,
        accountName: 'Jane Doe',
        address: '14 Maple Ave',
        serviceType: 'garage_door',
        scheduledAt: '2026-11-01T15:00:00.000Z',
        status: 'completed',
        technicianName: 'Taylor Tech',
      },
    ],
    requests: [],
    leads: [],
    invoices: [],
    quotes: [],
    paymentsEnabled: true,
  };
  const sent: unknown[] = [];
  await context.route('**/api/portal', (r) => r.fulfill({ json: portal }));
  await context.route('**/api/portal/requests', (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 201, json: { request } });
  });

  await page.goto('/portal');
  await expect(page.getByRole('heading', { name: 'Hi Jane' })).toBeVisible();
  const upcoming = page.getByRole('region', { name: 'Upcoming visits' });
  await expect(upcoming).toContainText('HVAC');
  await expect(upcoming).toContainText('Technician: Taylor Tech');
  await expect(page.getByRole('region', { name: 'Service history' })).toContainText('Garage door');

  await page.getByRole('button', { name: 'Request service' }).click();
  await page.getByLabel('What do you need?').selectOption({ label: 'Plumbing' });
  await page.getByLabel('Tell us more').fill('Leaky faucet');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Request sent.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your requests' })).toContainText(
    'Waiting for the office',
  );
  expect(sent).toEqual([{ serviceType: 'plumbing', details: 'Leaky faucet' }]);
});

test('a new homeowner without an account sends a request as a lead', async ({ page, context }) => {
  await signIn(context, jane);
  await context.route('**/api/portal', (r) =>
    r.fulfill({
      json: {
        emailVerified: true,
        accounts: [],
        visits: [],
        requests: [],
        leads: [],
        invoices: [],
        quotes: [],
        paymentsEnabled: false,
      },
    }),
  );
  await context.route('**/api/portal/requests', (r) =>
    r.fulfill({
      status: 201,
      json: { lead: { id: 9, serviceType: 'tree', createdAt: '2026-12-03T12:00:00.000Z' } },
    }),
  );
  await page.goto('/portal');
  await expect(page.getByRole('heading', { name: 'Welcome to Lyra' })).toBeVisible();
  await page.getByRole('button', { name: 'Request service' }).click();
  // No account yet: the form asks where the work is and how to reach them.
  await expect(page.getByLabel('Address where the work is')).toBeVisible();
  await page.getByLabel('Tell us more').fill('Dead oak');
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Our team will contact you about your request.')).toBeVisible();
});

test('the office schedules a customer request from the Jobs page', async ({ page, context }) => {
  await signIn(context, manager);
  await context.route('**/api/accounts', (r) => r.fulfill({ json: { accounts: [] } }));
  await context.route('**/api/jobs/technicians', (r) =>
    r.fulfill({ json: { technicians: [{ id: 7, name: 'Taylor Tech' }] } }),
  );
  await context.route('**/api/jobs', (r) => r.fulfill({ json: { jobs: [] } }));
  await context.route('**/api/service-requests?status=open', (r) =>
    r.fulfill({ json: { requests: [request] } }),
  );
  const sent: unknown[] = [];
  await context.route('**/api/service-requests/30/schedule', (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({
      status: 201,
      json: {
        request: { ...request, status: 'scheduled', jobId: 40 },
        job: {
          id: 40,
          accountId: 3,
          accountName: 'Jane Doe',
          address: null,
          serviceType: 'plumbing',
          scheduledAt: '2026-12-22T14:00:00.000Z',
          assignedTo: 7,
          technicianName: 'Taylor Tech',
          status: 'scheduled',
          notes: 'Customer request: Leaky faucet',
          createdAt: '',
          updatedAt: '',
        },
      },
    });
  });

  await page.goto('/jobs');
  const queue = page.getByRole('region', { name: /Customer requests/ });
  await expect(queue).toContainText('Plumbing for Jane Doe');
  await queue.getByRole('button', { name: 'Schedule' }).click();
  const form = page.getByRole('form', { name: 'Schedule Plumbing for Jane Doe' });
  // The preferred date is filled in.
  await expect(form.getByLabel('When')).toHaveValue('2026-12-22T09:00');
  await form.getByLabel('Technician').selectOption({ label: 'Taylor Tech' });
  await form.getByRole('button', { name: 'Schedule job' }).click();
  await expect(page.getByText('The customer can see it now.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Jane Doe/ })).toContainText('Plumbing');
  expect(sent[0]).toMatchObject({ assignedTo: 7 });
});

test('a client pays an invoice through Stripe and sees it paid', async ({ page, context }) => {
  await signIn(context, jane);
  const invoice = {
    id: 50,
    jobId: 2,
    accountId: 3,
    accountName: 'Jane Doe',
    serviceType: 'plumbing' as const,
    jobScheduledAt: '2026-11-01T15:00:00.000Z',
    amountCents: 12999,
    description: 'Replaced kitchen faucet',
    status: 'open' as const,
    paidAt: null,
    createdAt: '2026-11-02T00:00:00.000Z',
  };
  await context.route('**/api/portal', (r) =>
    r.fulfill({
      json: {
        emailVerified: true,
        accounts: [{ id: 3, name: 'Jane Doe', isBusiness: false, address: null, services: [] }],
        visits: [],
        requests: [],
        leads: [],
        invoices: [invoice],
        quotes: [],
        paymentsEnabled: true,
      },
    }),
  );
  await context.route('**/api/portal/invoices/50/checkout', (r) =>
    r.fulfill({ json: { url: 'http://127.0.0.1:4173/portal?paid=cs_test_1' } }),
  );
  const confirmed: unknown[] = [];
  await context.route('**/api/portal/invoices/confirm', (r) => {
    confirmed.push(r.request().postDataJSON());
    return r.fulfill({
      json: { invoice: { ...invoice, status: 'paid', paidAt: '2026-12-03T12:00:00.000Z' } },
    });
  });

  await page.goto('/portal');
  const invoices = page.getByRole('region', { name: 'Invoices' });
  await expect(invoices).toContainText('$129.99');
  await expect(invoices).toContainText('Due');
  // Stripe's hosted page is stubbed: it sends the client straight back with ?paid=.
  await invoices.getByRole('button', { name: /Pay \$129\.99/ }).click();
  await expect(page.getByText('Payment of $129.99 received. Thank you!')).toBeVisible();
  await expect(invoices).toContainText('Paid');
  await expect(page).toHaveURL('/portal');
  expect(confirmed).toEqual([{ sessionId: 'cs_test_1' }]);
});
