import { expect, test } from '@playwright/test';
import type { BrowserContext } from '@playwright/test';
import type { User } from '../src/types/auth';
import type { HistoryEntry } from '../src/types/history';

const entry = (over: Partial<HistoryEntry>): HistoryEntry => ({
  id: 1,
  entity: 'customer',
  entityId: 2,
  action: 'updated',
  label: 'Luis Ortega',
  changes: {},
  actor: 'Morgan Manager',
  createdAt: '2026-12-08T15:00:00.000Z',
  ...over,
});

async function signIn(context: BrowserContext) {
  const user: User = {
    id: 1,
    name: 'Jane',
    email: 'j@example.com',
    role: 'associate',
    createdAt: '',
  };
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user } }));
}

test('a lead’s history opens under their form, in plain words', async ({ page, context }) => {
  await signIn(context);
  const asked: string[] = [];
  await context.route(
    (url) => url.pathname === '/api/customers',
    (r) =>
      r.fulfill({
        json: {
          customers: [
            {
              id: 2,
              firstName: 'Luis',
              lastName: 'Ortega',
              email: null,
              phone: '555-0102',
              address: null,
              service: 'garage_door',
              status: 'opportunity',
              preferredContact: 'text',
              followUpDate: null,
              notes: null,
              createdBy: 1,
              accountId: null,
              convertedAt: null,
              lostAt: null,
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-01T00:00:00.000Z',
            },
          ],
        },
      }),
  );
  await context.route('**/api/history?**', (r) => {
    asked.push(new URL(r.request().url()).search);
    return r.fulfill({
      json: {
        history: [
          entry({
            id: 3,
            entity: 'quote',
            label: 'Q-0009: Opener swap',
            changes: {
              status: { from: 'draft', to: 'sent' },
              totalCents: { from: 35_000, to: 41_000 },
            },
          }),
          entry({
            id: 2,
            changes: {
              status: { from: 'lead', to: 'opportunity' },
              followUpDate: { from: null, to: '2026-12-20' },
            },
          }),
          entry({ id: 1, action: 'created', actor: 'Jane' }),
        ],
      },
    });
  });

  await page.goto('/dashboard');
  await page.getByRole('button', { name: /^Open/ }).first().click();
  const history = page.locator('.lead-history');
  // Nothing is fetched until it's opened.
  expect(asked).toEqual([]);
  await history.getByText('History').click();
  await expect(history.getByRole('listitem').first()).toContainText(
    'Morgan Manager changed the quote',
  );
  // (Dev StrictMode may ask twice.)
  expect(new Set(asked)).toEqual(new Set(['?customerId=2']));
  await expect(history).toContainText(/Status: Draft →\s*(changed to)?\s*Sent/);
  await expect(history).toContainText(/Total: \$350\.00 →\s*(changed to)?\s*\$410\.00/);
  await expect(history).toContainText(/Status: Lead →\s*(changed to)?\s*Opportunity/);
  await expect(history).toContainText(/Follow-up: \(empty\) →\s*(changed to)?\s*Dec 20, 2026/);
  await expect(history).toContainText('Jane added the lead');
  // The lead's own entries don't repeat their name.
  await expect(history).not.toContainText('Luis Ortega');
});
