import { expect, test } from '@playwright/test';
import type { TeamMember } from '../src/types/auth';

const member = (over: Partial<TeamMember>): TeamMember => ({
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role: 'manager',
  emailVerified: true,
  createdAt: '2026-09-01T00:00:00.000Z',
  deactivatedAt: null,
  ...over,
});

test('a manager removes, restores and deletes team members', async ({ page, context }) => {
  const users: TeamMember[] = [
    member({}),
    member({ id: 4, name: 'Taylor Tech', email: 't@example.com', role: 'technician' }),
    member({
      id: 5,
      name: 'Tylor Typo',
      email: 'typo@example.com',
      role: 'associate',
      deactivatedAt: '2026-12-01T12:00:00.000Z',
      deletable: true,
    }),
  ];
  const calls: string[] = [];
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user: users[0] } }));
  await context.route(
    (url) => url.pathname.startsWith('/api/users'),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'GET') return route.fulfill({ json: { users } });
      calls.push(`${req.method()} ${path}`);
      const id = Number(path.split('/')[3]);
      const i = users.findIndex((u) => u.id === id);
      if (req.method() === 'DELETE') {
        users.splice(i, 1);
        return route.fulfill({ status: 204 });
      }
      if (path.endsWith('/deactivate')) {
        users[i] = { ...users[i]!, deactivatedAt: '2026-12-09T12:00:00.000Z', deletable: false };
        return route.fulfill({ json: { user: users[i], unassigned: 2 } });
      }
      users[i] = { ...users[i]!, deactivatedAt: null, deletable: false };
      return route.fulfill({ json: { user: users[i] } });
    },
  );

  await page.goto('/team');
  const team = page.getByRole('region', { name: 'Team' });
  // You can't remove yourself (or another manager).
  await expect(team.getByRole('button', { name: 'Remove Morgan Manager' })).toHaveCount(0);
  await expect(team).not.toContainText('Tylor Typo');
  await expect(page.getByText('2 people')).toBeVisible();

  await team.getByRole('button', { name: 'Remove Taylor Tech' }).click();
  await expect(page.getByRole('dialog')).toContainText('Visits still ahead of them');
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('status')).toContainText(
    'Taylor Tech was removed. 2 upcoming visits are now unassigned.',
  );
  await expect(team).not.toContainText('Taylor Tech');

  await page.getByRole('button', { name: 'Show removed (2)' }).click();
  // Taylor has work, so only Restore; the typo account can go for good.
  await expect(page.getByRole('button', { name: 'Delete Taylor Tech for good' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete Tylor Typo for good' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('status')).toContainText('Tylor Typo was deleted.');

  await page.getByRole('button', { name: 'Restore Taylor Tech' }).click();
  await expect(page.getByRole('status')).toContainText('Taylor Tech is back on the team');
  await expect(team).toContainText('Taylor Tech');
  expect(calls).toEqual([
    'POST /api/users/4/deactivate',
    'DELETE /api/users/5',
    'POST /api/users/4/reactivate',
  ]);
});
