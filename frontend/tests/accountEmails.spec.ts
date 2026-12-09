import { expect, test } from '@playwright/test';
import type { User } from '../src/types/auth';

const casey: User = {
  id: 2,
  name: 'Casey Lin',
  email: 'casey@example.com',
  role: 'customer',
  emailVerified: false,
  createdAt: '2026-11-20T00:00:00.000Z',
};

test('forgot password sends a link without saying whether the account exists', async ({ page }) => {
  const sent: unknown[] = [];
  await page.route('**/api/auth/me', (r) =>
    r.fulfill({ status: 401, json: { error: 'Authentication required' } }),
  );
  await page.route('**/api/auth/forgot-password', (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 202, json: { message: 'ok' } });
  });
  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await page.getByLabel('Email').fill('casey@example.com');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText(/If casey@example.com has a Lyra account/)).toBeVisible();
  expect(sent).toEqual([{ email: 'casey@example.com' }]);
});

test('reset password shows the server’s password rule and then confirms', async ({ page }) => {
  await page.route('**/api/auth/me', (r) =>
    r.fulfill({ status: 401, json: { error: 'Authentication required' } }),
  );
  let attempt = 0;
  await page.route('**/api/auth/reset-password', (r) => {
    attempt += 1;
    if (attempt === 1) {
      return r.fulfill({
        status: 400,
        json: {
          error: 'This password has appeared in a data breach. Choose a different one.',
          details: {
            password: ['This password has appeared in a data breach. Choose a different one.'],
          },
        },
      });
    }
    return r.fulfill({ status: 204 });
  });
  await page.goto('/reset-password?token=abc');
  await page.getByLabel('New password', { exact: true }).fill('password1234');
  await page.getByLabel('Confirm new password').fill('password1234');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByText(/appeared in a data breach/)).toBeVisible();

  await page.getByLabel('New password', { exact: true }).fill('correct horse battery');
  await page.getByLabel('Confirm new password').fill('correct horse battery');
  await page.getByRole('button', { name: 'Set new password' }).click();
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
});

test('the email link confirms the address once', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/auth/me', (r) =>
    r.fulfill({ status: 401, json: { error: 'Authentication required' } }),
  );
  await page.route('**/api/auth/verify-email', (r) => {
    calls += 1;
    return r.fulfill({ json: { user: { ...casey, emailVerified: true } } });
  });
  await page.goto('/verify-email?token=abc');
  await expect(page.getByRole('heading', { name: 'Email confirmed' })).toBeVisible();
  expect(calls).toBe(1);
});

test('an unconfirmed customer sees a banner and can resend the link', async ({ page, context }) => {
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { user: casey } }));
  await page.route('**/api/auth/resend-verification', (r) => r.fulfill({ status: 204 }));
  // Customers land on their portal, which loads its own data.
  await page.route('**/api/portal', (r) =>
    r.fulfill({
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
  await page.goto('/dashboard');
  await expect(page).toHaveURL('/portal');
  await expect(page.getByText('Confirm your email.')).toBeVisible();
  await page.getByRole('button', { name: 'Send a new link' }).click();
  await expect(page.getByText('A new link is on its way.')).toBeVisible();
});

test('password boxes stay free of autocorrect when shown as text', async ({ page }) => {
  await page.goto('/reset-password?token=abc');
  await page.getByLabel(/show password/i).check();
  for (const box of [
    page.getByLabel('New password', { exact: true }),
    page.getByLabel('Confirm new password', { exact: true }),
  ]) {
    await expect(box).toHaveAttribute('type', 'text');
    await expect(box).toHaveAttribute('autocapitalize', 'none');
    await expect(box).toHaveAttribute('autocorrect', 'off');
    await expect(box).toHaveAttribute('spellcheck', 'false');
  }
});
