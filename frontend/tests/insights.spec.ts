import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { ManagerSummary, RangeKey, TechnicianSummary } from '../src/types/metrics';

const manager: User = {
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role: 'manager',
  createdAt: '2026-09-01T00:00:00.000Z',
};
const technician: User = { ...manager, id: 2, name: 'Taylor Tech', role: 'technician' };

const period = (range: RangeKey) => ({
  range,
  bucket: range === '12m' ? ('month' as const) : ('day' as const),
  from: '2026-11-09T05:00:00.000Z',
  to: '2026-12-09T05:00:00.000Z',
  previousFrom: '2026-10-10T04:00:00.000Z',
});

function summary(range: RangeKey): ManagerSummary {
  const big = range === '12m';
  return {
    period: period(range),
    revenue: {
      collectedCents: big ? 91_556_700 : 8_172_700,
      previousCents: 9_077_100,
      outstandingCents: 4_952_500,
      outstandingCount: 26,
      overdueCount: 7,
    },
    pipeline: {
      leads: 45,
      opportunities: 34,
      newLeads: 59,
      previousNewLeads: 25,
      won: 4,
      lost: 7,
      winRate: 4 / 11,
      avgDaysToWin: 17.2,
    },
    jobs: {
      completed: 76,
      previousCompleted: 64,
      cancelled: 4,
      cancellationRate: 0.05,
      nextSevenDays: 21,
      inProgress: 2,
      avgHours: 3.6,
    },
    requests: { open: 12, received: 25 },
    quotes: {
      openCount: 6,
      openCents: 1_845_000,
      accepted: 4,
      acceptedCents: 1_210_000,
      declined: 2,
      acceptRate: 4 / 6,
    },
    series: [
      { start: '2026-12-06', revenueCents: 920_000, jobsCompleted: 5 },
      { start: '2026-12-07', revenueCents: 119_700, jobsCompleted: 6 },
      { start: '2026-12-08', revenueCents: 0, jobsCompleted: 0 },
    ],
    services: [
      { serviceType: 'flooring', name: 'Flooring', jobsCompleted: 7, revenueCents: 3_530_000 },
      { serviceType: 'hvac', name: 'HVAC', jobsCompleted: 13, revenueCents: 1_240_000 },
      { serviceType: 'lawn', name: 'Lawn Services', jobsCompleted: 0, revenueCents: 0 },
    ],
    technicians: [
      { id: 2, name: 'Taylor Tech', completed: 22, upcoming: 5, revenueCents: 1_090_000 },
    ],
    interactions: [{ type: 'call', count: 56 }],
    renewals: [{ accountId: 9, name: 'Derek Lewis', endDate: '2026-12-18', daysLeft: 10 }],
  };
}

const mine: TechnicianSummary = {
  period: period('30d'),
  jobs: { completed: 22, previousCompleted: 13, nextSevenDays: 5, inProgress: 1, avgHours: 3.3 },
  series: [{ start: '2026-12-08', revenueCents: 0, jobsCompleted: 2 }],
  services: [{ serviceType: 'hvac', name: 'HVAC', jobsCompleted: 2, revenueCents: 0 }],
  upcoming: [
    {
      id: 5,
      serviceType: 'hvac',
      scheduledAt: '2026-12-09T15:00:00.000Z',
      status: 'scheduled',
      accountName: 'John Smith',
      city: 'Charlotte',
    },
  ],
};

async function signedInAs(context: BrowserContext, me: User) {
  const ranges: string[] = [];
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: me } }));
  await context.route('**/api/metrics/summary**', (route) => {
    const range = (new URL(route.request().url()).searchParams.get('range') ?? '30d') as RangeKey;
    ranges.push(range);
    return route.fulfill({ json: summary(range) });
  });
  await context.route('**/api/metrics/mine**', (route) => route.fulfill({ json: mine }));
  return { ranges };
}

test('a manager sees revenue, tiles and breakdowns, and can switch the range', async ({
  page,
  context,
}) => {
  const server = await signedInAs(context, manager);
  await page.goto('/insights');

  await expect(page.getByRole('link', { name: 'Insights' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByText('$81,727')).toBeVisible();
  await expect(page.getByText('10% vs previous 30 days')).toBeVisible();
  await expect(page.locator('.viz-tile', { hasText: 'Win rate' })).toContainText('36%');
  await expect(page.getByText('4 won of 11 closed leads')).toBeVisible();
  // Services with nothing in the period are left out.
  const services = page.getByRole('list', { name: 'Revenue by service' });
  await expect(services.getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('link', { name: 'Derek Lewis' })).toHaveAttribute(
    'href',
    '/accounts/9',
  );

  // Every charted value is readable without hovering.
  await page.getByText('Show as table').first().click();
  await expect(page.getByRole('row', { name: /Dec 7.*\$1,197.*6 jobs completed/ })).toBeVisible();

  await page.getByRole('button', { name: '12 months' }).click();
  await expect(page).toHaveURL(/range=12m/);
  await expect(page.getByText('$915,567')).toBeVisible();
  // No comparison for 12 months: the history doesn't reach back a second year.
  await expect(page.getByText(/vs previous/)).toHaveCount(0);
  // (Dev mode mounts twice, so 30d may be asked for more than once.)
  expect(server.ranges[0]).toBe('30d');
  expect(server.ranges.at(-1)).toBe('12m');
});

test('the revenue chart reads out each column from the keyboard', async ({ page, context }) => {
  await signedInAs(context, manager);
  await page.goto('/insights');
  const chart = page.getByRole('group', { name: /Revenue collected per day/ });
  await chart.focus();
  await expect(chart.getByRole('status')).toContainText('$0');
  await page.keyboard.press('ArrowLeft');
  await expect(chart.getByRole('status')).toContainText('$1,197');
  await expect(chart.getByRole('status')).toContainText('6 jobs completed');
});

test('a technician sees their own work, and an unknown range falls back to 30 days', async ({
  page,
  context,
}) => {
  await signedInAs(context, technician);
  await page.goto('/insights?range=forever');
  await expect(page.getByRole('heading', { name: 'My work' })).toBeVisible();
  await expect(page.getByRole('button', { name: '30 days' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('69% vs previous 30 days')).toBeVisible();
  await expect(page.getByText('John Smith')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Insights' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'My work' })).toBeVisible();
});
