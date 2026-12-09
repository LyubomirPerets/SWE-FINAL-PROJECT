import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { Job } from '../src/types/jobs';

const manager: User = {
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role: 'manager',
  createdAt: '2026-09-01T00:00:00.000Z',
};
const tech: User = {
  id: 7,
  name: 'Taylor Tech',
  email: 't@example.com',
  role: 'technician',
  createdAt: '2026-09-01T00:00:00.000Z',
};

const baseJob: Job = {
  id: 10,
  accountId: 3,
  accountName: 'Jane Doe',
  address: '14 Maple Ave, Springfield',
  serviceType: 'garage_door',
  scheduledAt: '2026-12-10T15:00:00.000Z',
  assignedTo: 7,
  technicianName: 'Taylor Tech',
  status: 'scheduled',
  notes: 'Broken spring',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

async function signedInAs(context: BrowserContext, me: User) {
  const server = { jobs: [{ ...baseJob }], sent: [] as { method: string; body: unknown }[] };
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: me } }));
  await context.route('**/api/accounts', (route) =>
    route.fulfill({ json: { accounts: [{ id: 3, name: 'Jane Doe' }] } }),
  );
  await context.route('**/api/service-requests*', (route) =>
    route.fulfill({ json: { requests: [] } }),
  );
  await context.route('**/api/jobs/technicians', (route) =>
    route.fulfill({ json: { technicians: [{ id: 7, name: 'Taylor Tech' }] } }),
  );
  await context.route(
    (url) => /^\/api\/jobs(\/\d+)?$/.test(url.pathname),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') return route.fulfill({ json: { jobs: server.jobs } });
      const body = req.postDataJSON() as Partial<Job>;
      server.sent.push({ method: req.method(), body });
      if (req.method() === 'POST') {
        const job = { ...baseJob, ...body, id: 11, technicianName: null } as Job;
        server.jobs.push(job);
        return route.fulfill({ status: 201, json: { job } });
      }
      const job = Object.assign(server.jobs[0]!, body);
      return route.fulfill({ json: { job } });
    },
  );
  return server;
}

test('a technician starts and completes their job', async ({ page, context }) => {
  const server = await signedInAs(context, tech);
  await page.goto('/jobs');

  await expect(page.getByRole('heading', { name: 'My jobs' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Leads' })).toHaveCount(0);
  const row = page.getByRole('row', { name: /Jane Doe/ });
  await expect(row).toContainText('14 Maple Ave, Springfield');
  await expect(row).toContainText('Scheduled');

  await row.getByRole('button', { name: 'Start the job for Jane Doe' }).click();
  await expect(row).toContainText('In progress');
  await row.getByRole('button', { name: 'Complete the job for Jane Doe' }).click();
  await expect(page.getByText('Jane Doe: completed.')).toBeVisible();
  expect(server.sent).toEqual([
    { method: 'PATCH', body: { status: 'in_progress' } },
    { method: 'PATCH', body: { status: 'completed' } },
  ]);
});

test('the office schedules a job for an account', async ({ page, context }) => {
  const server = await signedInAs(context, manager);
  await page.goto('/jobs');

  await page.getByRole('button', { name: 'Schedule job' }).click();
  await page.getByRole('button', { name: 'Schedule job' }).last().click();
  await expect(page.getByText('Account is required')).toBeVisible();

  await page.getByLabel('Account').selectOption({ label: 'Jane Doe' });
  await page.getByLabel('Trade').selectOption({ label: 'Plumbing' });
  await page.getByLabel('When').fill('2026-12-12T09:30');
  await page.getByLabel('Technician', { exact: true }).selectOption({ label: 'Taylor Tech' });
  await page.getByRole('button', { name: 'Schedule job' }).last().click();

  await expect(page.getByText('Job scheduled for Jane Doe.')).toBeVisible();
  const sent = server.sent[0]!;
  expect(sent.method).toBe('POST');
  expect(sent.body).toMatchObject({ accountId: 3, serviceType: 'plumbing', assignedTo: 7 });
  expect(new Date((sent.body as Job).scheduledAt).getTime()).toBe(
    new Date('2026-12-12T09:30').getTime(),
  );
});

test('a slot picked on the week opens the form for that day and technician', async ({
  page,
  context,
}) => {
  const server = await signedInAs(context, manager);
  await page.goto('/jobs?book=2026-12-12&tech=7');

  await expect(page.getByLabel('When')).toHaveValue('2026-12-12T09:00');
  await expect(page.getByLabel('Technician', { exact: true })).toHaveValue('7');
  await page.getByLabel('Account').selectOption({ label: 'Jane Doe' });
  await page.getByRole('button', { name: 'Schedule job' }).last().click();

  await expect(page.getByText('Job scheduled for Jane Doe.')).toBeVisible();
  expect(server.sent[0]!.body).toMatchObject({ accountId: 3, assignedTo: 7 });
  await expect(page.getByRole('link', { name: 'Back to the week' })).toHaveAttribute(
    'href',
    /^\/schedule\?week=2026-12-0\d$/,
  );
  await expect(page).toHaveURL('/jobs');
});

test('the office sends a visit reminder', async ({ page, context }) => {
  await signedInAs(context, manager);
  await context.route('**/api/reminders/jobs/10', (route) =>
    route.fulfill({ json: { result: { jobId: 10, emails: 1, texts: 1, failures: [] } } }),
  );
  await page.goto('/jobs');
  const row = page.getByRole('row', { name: /Jane Doe/ });
  await row.getByRole('button', { name: 'Send Jane Doe a reminder' }).click();
  await expect(page.getByText('Reminder sent to Jane Doe: 1 email and 1 text.')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Send Jane Doe a reminder' })).toHaveText(
    'Remind again',
  );
});
