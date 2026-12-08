import { expect, test } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { Job } from '../src/types/jobs';

const manager: User = {
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role: 'manager',
  createdAt: '2026-09-01T00:00:00.000Z',
};

const visit = (over: Partial<Job>): Job => ({
  id: 20,
  accountId: 3,
  accountName: 'Jane Doe',
  address: null,
  serviceType: 'lawn',
  scheduledAt: '2026-12-15T14:00:00.000Z',
  assignedTo: 7,
  technicianName: 'Taylor Tech',
  status: 'scheduled',
  notes: null,
  invoice: null,
  reminderSentAt: null,
  startedAt: null,
  completedAt: null,
  series: { id: 5, frequency: 'weekly', endsOn: null, stopped: false },
  createdAt: '2026-12-08T00:00:00.000Z',
  updatedAt: '2026-12-08T00:00:00.000Z',
  ...over,
});

test('the office sets up, changes and stops a weekly visit', async ({ page, context }) => {
  let jobs: Job[] = [];
  const sent: { url: string; body: unknown }[] = [];
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user: manager } }));
  await context.route('**/api/accounts', (r) =>
    r.fulfill({ json: { accounts: [{ id: 3, name: 'Jane Doe' }] } }),
  );
  await context.route('**/api/service-requests*', (r) => r.fulfill({ json: { requests: [] } }));
  await context.route('**/api/jobs/technicians', (r) =>
    r.fulfill({ json: { technicians: [{ id: 7, name: 'Taylor Tech' }] } }),
  );
  await context.route(
    (url) => url.pathname.startsWith('/api/jobs') && url.pathname !== '/api/jobs/technicians',
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'GET') return route.fulfill({ json: { jobs } });
      sent.push({ url: `${req.method()} ${path}`, body: req.postDataJSON() });
      if (path === '/api/jobs') {
        jobs = [0, 1, 2].map((i) =>
          visit({
            id: 20 + i,
            scheduledAt: new Date(Date.UTC(2026, 11, 15 + 7 * i, 14)).toISOString(),
          }),
        );
        return route.fulfill({ status: 201, json: { job: jobs[0], booked: 9 } });
      }
      if (path.endsWith('/stop')) {
        jobs = [visit({ series: { id: 5, frequency: 'weekly', endsOn: null, stopped: true } })];
        return route.fulfill({ json: { removed: 8 } });
      }
      return route.fulfill({ json: { updated: 8, removed: 0, added: 0 } });
    },
  );

  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Schedule job' }).click();
  await page.getByLabel('Account', { exact: true }).selectOption({ label: 'Jane Doe' });
  await page.getByLabel('Trade', { exact: true }).selectOption({ label: 'Lawn services' });
  await page.getByLabel('When').fill('2026-12-15T09:00');
  await page.getByLabel('Repeats').selectOption({ label: 'Every week' });
  await page.locator('form').getByRole('button', { name: 'Schedule job' }).click();

  await expect(page.getByRole('status')).toContainText(
    'Repeating visit set up for Jane Doe: every week. 9 visits booked so far',
  );
  expect(sent[0]!.body).toMatchObject({ repeat: { frequency: 'weekly', endsOn: null } });
  await expect(page.locator('.job-repeat')).toHaveCount(3);

  // The panel under a series visit changes every upcoming one.
  await page.getByRole('button', { name: 'Edit the job for Jane Doe' }).first().click();
  const panel = page.getByRole('region', { name: 'All upcoming visits' });
  await expect(panel).toContainText('This visit repeats: every week.');
  await panel.getByLabel('Repeat until (optional)').fill('2027-03-30');
  await panel.getByLabel('Notes').fill('Back gate');
  await panel.getByRole('button', { name: 'Apply to upcoming visits' }).click();
  await expect(page.getByRole('status')).toContainText('Updated 8 upcoming visits.');
  expect(sent[1]).toEqual({
    url: 'PATCH /api/jobs/series/5',
    body: { assignedTo: 7, notes: 'Back gate', endsOn: '2027-03-30' },
  });

  await page.getByRole('button', { name: 'Edit the job for Jane Doe' }).first().click();
  await page.getByRole('button', { name: 'Stop repeating' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Stop repeating' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Stopped repeating visits to Jane Doe. Removed 8 upcoming visits.',
  );
  expect(sent[2]!.url).toBe('POST /api/jobs/series/5/stop');
  await expect(page.locator('.job-repeat')).toHaveCount(0);
});
