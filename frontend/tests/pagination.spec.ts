import { expect, test, type Page } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { Account } from '../src/types/crm';

const manager: User = {
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role: 'manager',
  createdAt: '2026-09-01T00:00:00.000Z',
};

// 60 accounts: three pages of 25, 25 and 10.
const accounts: Account[] = Array.from({ length: 60 }, (_, i) => ({
  id: i + 1,
  isBusiness: i % 2 === 0,
  name: `Account ${String(i + 1).padStart(2, '0')}`,
  address1: null,
  address2: null,
  city: null,
  state: null,
  zipcode: null,
  status: 'active',
  startDate: null,
  endDate: null,
  contactCount: 0,
  services: [],
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
}));

test.beforeEach(async ({ context }) => {
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: manager } }));
  await context.route('**/api/accounts', (route) => route.fulfill({ json: { accounts } }));
});

const rows = (page: Page) => page.getByRole('region', { name: 'Account list' }).locator('tbody tr');

test('a long list is split into pages', async ({ page }) => {
  await page.goto('/accounts');
  const pages = page.getByRole('navigation', { name: 'Pages of accounts' });

  await expect(rows(page)).toHaveCount(25);
  await expect(pages.getByText('Showing 1–25 of 60 accounts')).toBeVisible();
  await expect(pages.getByRole('button', { name: 'Previous' })).toBeDisabled();
  await expect(pages.getByRole('button', { name: 'Page 1' })).toHaveAttribute(
    'aria-current',
    'page',
  );

  await pages.getByRole('button', { name: 'Next' }).click();
  await expect(rows(page).first()).toContainText('Account 26');
  await expect(pages.getByText('Showing 26–50 of 60 accounts')).toBeVisible();

  await pages.getByRole('button', { name: 'Page 3' }).click();
  await expect(rows(page)).toHaveCount(10);
  await expect(rows(page).last()).toContainText('Account 60');
  await expect(pages.getByRole('button', { name: 'Next' })).toBeDisabled();
});

test('changing a filter goes back to the first page', async ({ page }) => {
  await page.goto('/accounts');
  const pages = page.getByRole('navigation', { name: 'Pages of accounts' });
  await pages.getByRole('button', { name: 'Page 3' }).click();
  await expect(rows(page)).toHaveCount(10);

  // 30 businesses: two pages, starting on the first.
  await page.getByLabel('Filter by account type').selectOption('business');
  await expect(pages.getByText('Showing 1–25 of 30 accounts')).toBeVisible();
  await expect(rows(page).first()).toContainText('Account 01');

  // A single page of results shows no page controls.
  await page.getByLabel('Search accounts').fill('Account 0');
  await expect(rows(page)).toHaveCount(5);
  await expect(pages).toHaveCount(0);
});
