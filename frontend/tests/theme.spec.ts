import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import type { User } from '../src/types/auth';

const manager: User = {
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role: 'manager',
  createdAt: '2026-09-01T00:00:00.000Z',
};

async function signedIn(context: BrowserContext) {
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (route) => route.fulfill({ json: { user: manager } }));
  await context.route('**/api/users', (route) => route.fulfill({ json: { users: [manager] } }));
}

const sky = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--sky').trim());

const toggle = (page: Page) => page.getByRole('switch', { name: 'Light mode' });
/** The switch lives in the account menu behind the initials. */
const openAccount = (page: Page) => page.getByRole('button', { name: /^Signed in as/ }).click();

test('the header switch turns a signed-in page light and back to dark', async ({
  page,
  context,
}) => {
  await signedIn(context);
  await page.goto('/team');
  await openAccount(page);
  await expect(toggle(page)).toHaveAttribute('aria-checked', 'false');
  expect(await sky(page)).toBe('#05070c');

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await sky(page)).toBe('#f5f7fb');

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-checked', 'false');
  expect(await sky(page)).toBe('#05070c');
});

test('the choice survives a reload and works from the keyboard', async ({ page, context }) => {
  await signedIn(context);
  await page.goto('/team');
  await openAccount(page);
  await toggle(page).focus();
  await page.keyboard.press('Space');
  await expect(toggle(page)).toHaveAttribute('aria-checked', 'true');

  await page.reload();
  await openAccount(page);
  await expect(toggle(page)).toHaveAttribute('aria-checked', 'true');
  expect(await sky(page)).toBe('#f5f7fb');
});

test('signed-out pages have no switch and keep the night sky', async ({ page }) => {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ status: 401, json: { error: 'Authentication required' } }),
  );
  await page.addInitScript(() => localStorage.setItem('lyra-theme', 'light'));
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(toggle(page)).toHaveCount(0);
  expect(await sky(page)).toBe('#05070c');
});
