import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { Job } from '../src/types/jobs';

// Wednesday, Dec 9 2026, mid-morning: the week shown is Mon Dec 7 – Sun Dec 13.
const NOW = new Date(2026, 11, 9, 10, 0);
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();

function job(over: Partial<Job>): Job {
  return {
    id: 1,
    accountId: 3,
    accountName: 'Jane Doe',
    address: '14 Maple Ave, Springfield',
    serviceType: 'hvac',
    scheduledAt: at(9, 9),
    assignedTo: 2,
    technicianName: 'Taylor Tech',
    status: 'scheduled',
    notes: 'Gate code 1234',
    invoice: null,
    reminderSentAt: null,
    startedAt: null,
    completedAt: null,
    createdAt: at(1, 9),
    updatedAt: at(1, 9),
    ...over,
  };
}

async function signedInAs(context: BrowserContext, role: User['role']) {
  const me: User = { id: 2, name: 'Taylor Tech', email: 't@example.com', role, createdAt: '' };
  const server = {
    jobs: [
      job({ id: 1 }),
      job({
        id: 2,
        accountName: 'Acme Corp',
        scheduledAt: at(10, 13),
        assignedTo: null,
        technicianName: null,
      }),
      job({
        id: 3,
        accountName: 'Globex',
        scheduledAt: at(7, 8),
        assignedTo: 5,
        technicianName: 'Sam Rivera',
        status: 'completed',
      }),
    ],
    queries: [] as string[],
    patches: [] as unknown[],
  };
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: me } }));
  await context.route(
    (url) => url.pathname.startsWith('/api/jobs'),
    (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname === '/api/jobs/technicians')
        return route.fulfill({
          json: {
            technicians: [
              { id: 5, name: 'Sam Rivera' },
              { id: 2, name: 'Taylor Tech' },
            ],
          },
        });
      if (req.method() === 'PATCH') {
        const id = Number(url.pathname.split('/')[3]);
        const body = req.postDataJSON() as { assignedTo: number | null; scheduledAt: string };
        server.patches.push(body);
        const i = server.jobs.findIndex((j) => j.id === id);
        server.jobs[i] = {
          ...server.jobs[i]!,
          ...body,
          technicianName: body.assignedTo === 5 ? 'Sam Rivera' : 'Taylor Tech',
        };
        return route.fulfill({ json: { job: server.jobs[i] } });
      }
      server.queries.push(url.search);
      const from = url.searchParams.get('from')!;
      const to = url.searchParams.get('to')!;
      const jobs = server.jobs.filter(
        (j) =>
          j.scheduledAt >= from &&
          j.scheduledAt < to &&
          (role !== 'technician' || j.assignedTo === me.id),
      );
      return route.fulfill({ json: { jobs } });
    },
  );
  return server;
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

test('the office sees the week by technician and reassigns a visit', async ({ page, context }) => {
  const server = await signedInAs(context, 'associate');
  await page.goto('/schedule');

  await expect(page.getByText('Dec 7 – 13, 2026')).toBeVisible();
  await expect(page.getByText('1 unassigned')).toBeVisible();
  const rows = page.locator('table.schedule tbody tr');
  await expect(rows.nth(0)).toContainText('Unassigned');
  await expect(rows.nth(0)).toContainText('Acme Corp');
  await expect(rows.filter({ hasText: 'Sam Rivera' })).toContainText('Globex');
  await expect(page.getByRole('columnheader', { name: /Wed\s*9/ })).toHaveAttribute(
    'aria-current',
    'date',
  );

  await page.getByRole('button', { name: /Acme Corp/ }).click();
  const panel = page.getByRole('region', { name: /Acme Corp/ });
  await expect(panel.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await panel.getByLabel('Technician').selectOption({ label: 'Sam Rivera' });
  await panel.getByRole('button', { name: 'Save changes' }).click();
  await expect(panel.getByRole('status')).toContainText('Saved. Sam Rivera');
  expect(server.patches).toEqual([{ assignedTo: 5, scheduledAt: at(10, 13) }]);
  await expect(page.getByText('1 unassigned')).toHaveCount(0);
  await expect(rows.filter({ hasText: 'Sam Rivera' })).toContainText('Acme Corp');

  // Completed visits can't be moved from here.
  await page.getByRole('button', { name: /Globex/ }).click();
  await expect(page.getByText('Completed visits can’t be moved.')).toBeVisible();
});

test('week buttons move the window and keep it in the URL', async ({ page, context }) => {
  const server = await signedInAs(context, 'manager');
  await page.goto('/schedule');
  await page.getByRole('button', { name: /Next/ }).click();
  await expect(page).toHaveURL(/week=2026-12-14/);
  await expect(page.getByText('Dec 14 – 20, 2026')).toBeVisible();
  await expect(page.getByRole('button', { name: /Acme Corp/ })).toHaveCount(0);
  expect(server.queries.at(-1)).toContain(encodeURIComponent(new Date(2026, 11, 14).toISOString()));

  await page.getByRole('button', { name: 'This week' }).click();
  await expect(page).not.toHaveURL(/week=/);
  await expect(page.getByRole('button', { name: /Acme Corp/ })).toBeVisible();

  await page.goto('/schedule?week=2026-11-30');
  await expect(page.getByText('Nov 30 – Dec 6, 2026')).toBeVisible();
});

test('technicians see only their own row, read-only', async ({ page, context }) => {
  await signedInAs(context, 'technician');
  await page.goto('/schedule');
  await expect(page.getByRole('heading', { name: 'My week' })).toBeVisible();
  await expect(page.locator('table.schedule tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: /Jane Doe/ }).click();
  await expect(page.getByText('Gate code 1234')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
});

test('the list and the week are one Jobs tab, and an empty slot books a visit', async ({
  page,
  context,
}) => {
  await signedInAs(context, 'associate');
  await page.goto('/schedule');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Jobs' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Schedule' })).toHaveCount(0);
  const views = page.getByRole('navigation', { name: 'Show jobs as' });
  await expect(views.getByRole('link', { name: 'Week' })).toHaveAttribute('aria-current', 'page');
  await expect(views.getByRole('link', { name: 'List' })).toHaveAttribute('href', '/jobs');

  await expect(
    page.getByRole('link', { name: 'Book a visit for Sam Rivera on Friday, December 11' }),
  ).toHaveAttribute('href', '/jobs?book=2026-12-11&tech=5');
  await expect(
    page.getByRole('link', { name: 'Book a visit for nobody yet on Friday, December 11' }),
  ).toHaveAttribute('href', '/jobs?book=2026-12-11');
  // Days already gone can't be booked.
  await expect(page.getByRole('link', { name: /on Tuesday, December 8$/ })).toHaveCount(0);
});

test('technicians have no booking slots', async ({ page, context }) => {
  await signedInAs(context, 'technician');
  await page.goto('/schedule');
  await expect(page.getByRole('heading', { name: 'My week' })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Book a visit/ })).toHaveCount(0);
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'My jobs' }),
  ).toHaveAttribute('aria-current', 'page');
});
