import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';

const people: User[] = [
  {
    id: 1,
    name: 'Morgan Manager',
    email: 'm@example.com',
    role: 'manager',
    createdAt: '2026-09-01T00:00:00.000Z',
  },
  {
    id: 2,
    name: 'Casey Lin',
    email: 'casey@example.com',
    role: 'customer',
    createdAt: '2026-11-20T00:00:00.000Z',
  },
  {
    id: 3,
    name: 'Alex Rivera',
    email: 'alex@example.com',
    role: 'associate',
    createdAt: '2026-10-02T00:00:00.000Z',
  },
];

async function signedInAs(context: BrowserContext, me: User) {
  const server = {
    users: people.map((u) => ({ ...u })),
    patches: [] as unknown[],
    patchStatus: 200,
  };
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: me } }));
  await context.route(
    (url) => url.pathname.startsWith('/api/users'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: { users: server.users } });
      const id = Number(new URL(req.url()).pathname.split('/')[3]);
      const body = req.postDataJSON() as { role: User['role'] };
      server.patches.push({ id, ...body });
      if (server.patchStatus !== 200)
        return route.fulfill({
          status: server.patchStatus,
          json: { error: 'Managers can’t be changed here.' },
        });
      const user = server.users.find((u) => u.id === id)!;
      user.role = body.role;
      return route.fulfill({ json: { user } });
    },
  );
  return server;
}

test('a manager promotes a customer to associate from the Team page', async ({ page, context }) => {
  const server = await signedInAs(context, people[0]!);
  await page.goto('/team');
  await expect(page.getByRole('heading', { name: 'Team' })).toBeVisible();
  await expect(page.getByText('3 people, 1 without staff access')).toBeVisible();
  // Managers are shown, not editable.
  await expect(page.getByLabel('Role for Morgan Manager')).toHaveCount(0);

  await page.getByLabel('Role for Casey Lin').selectOption('associate');
  await expect(page.getByRole('status')).toHaveText('Casey Lin is now an associate.');
  expect(server.patches).toEqual([{ id: 2, role: 'associate' }]);
  await expect(page.getByLabel('Role for Casey Lin')).toHaveValue('associate');
  await expect(page.getByText('3 people', { exact: true })).toBeVisible();
});

test('a refused role change shows the reason', async ({ page, context }) => {
  const server = await signedInAs(context, people[0]!);
  server.patchStatus = 409;
  await page.goto('/team');
  await page.getByLabel('Role for Alex Rivera').selectOption('technician');
  await expect(page.getByRole('alert')).toHaveText('Managers can’t be changed here.');
});

test('only managers see the Team page', async ({ page, context }) => {
  await signedInAs(context, people[2]!);
  await context.route('**/api/customers', (route) => route.fulfill({ json: { customers: [] } }));
  await page.goto('/dashboard');
  await expect(page.getByRole('link', { name: 'Team' })).toHaveCount(0);
  await page.goto('/team');
  await expect(
    page.getByRole('heading', { name: 'You don’t have access to this page' }),
  ).toBeVisible();
});

test('customers are sent to their portal instead of the CRM', async ({ page, context }) => {
  await signedInAs(context, people[1]!);
  await context.route('**/api/portal', (route) =>
    route.fulfill({
      json: {
        emailVerified: false,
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
  for (const path of ['/dashboard', '/accounts', '/services', '/team']) {
    await page.goto(path);
    await expect(page).toHaveURL('/portal');
    await expect(page.getByRole('heading', { name: 'Hi Casey' })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: /^Signed in as/ })).toBeVisible();
});

test('a manager’s Services, Team and Billing live under Settings', async ({ page, context }) => {
  await signedInAs(context, people[0]!);
  await page.goto('/team');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText([
    'Insights',
    'Leads',
    'Quotes',
    'Jobs',
    'Accounts',
  ]);

  const settings = nav.getByRole('button', { name: 'Settings' });
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  await expect(settings).toHaveClass('is-current');
  await settings.click();
  await expect(nav.getByRole('link', { name: 'Team' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Billing' })).toHaveAttribute('href', '/billing');
  // Escape closes it and puts focus back on the button.
  await page.keyboard.press('Escape');
  await expect(nav.getByRole('link', { name: 'Team' })).toBeHidden();
  await expect(settings).toBeFocused();
  // So does clicking elsewhere.
  await settings.click();
  await page.getByRole('heading', { name: 'Team' }).click();
  await expect(nav.getByRole('link', { name: 'Services' })).toBeHidden();
});

test('associates keep Services in the main nav, with no Settings menu', async ({
  page,
  context,
}) => {
  await signedInAs(context, people[2]!);
  await context.route('**/api/customers', (route) => route.fulfill({ json: { customers: [] } }));
  await page.goto('/dashboard');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link')).toHaveText([
    'Leads',
    'Quotes',
    'Jobs',
    'Accounts',
    'Services',
  ]);
  await expect(nav.getByRole('button', { name: 'Settings' })).toHaveCount(0);
});
