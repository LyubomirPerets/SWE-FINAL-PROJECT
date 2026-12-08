import { expect, test } from '@playwright/test';
import type { User } from '../src/types/auth';

const manager: User = {
  id: 1,
  name: 'Morgan Manager',
  email: 'm@example.com',
  role: 'manager',
  createdAt: '2026-09-01T00:00:00.000Z',
};

const csv = [
  'First Name,Last Name,E-mail,Phone Number,Service,Notes',
  'Maria,Gonzalez,maria@example.com,(704) 555-0181,HVAC,"Wants a quote, before winter"',
  ',Nobody,bad,,HVAC,',
  'Priya,Shah,priya@example.com,,Lawn,"Line one',
  'line two"',
].join('\r\n');

test('the office maps, checks and imports a CSV of leads', async ({ page, context }) => {
  const sent: { rows: Record<string, string>[]; commit: boolean }[] = [];
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user: manager } }));
  await context.route('**/api/import/leads', (route) => {
    const body = route.request().postDataJSON() as (typeof sent)[number];
    sent.push(body);
    const results = [
      { row: 1, status: body.commit ? 'imported' : 'ok', id: 50 },
      { row: 2, status: 'invalid', errors: { firstName: 'First name is required' } },
      { row: 3, status: 'duplicate', duplicateOf: 'Priya Shah (already in Lyra)' },
    ];
    return route.fulfill({ json: { results, imported: body.commit ? 1 : 0 } });
  });

  await page.goto('/import?kind=leads');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'leads.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`\uFEFF${csv}`),
  });
  await expect(page.getByText('leads.csv: 3 rows, 6 columns.')).toBeVisible();

  // Headers were matched; the stage column isn't in the file.
  await expect(page.getByLabel('Email')).toHaveValue('2');
  await expect(page.getByLabel('Trade')).toHaveValue('4');
  await expect(page.getByLabel('Stage')).toHaveValue('');
  await page.getByLabel('Notes').selectOption({ label: 'Skip' });

  await page.getByRole('button', { name: 'Check 3 rows' }).click();
  await expect(page.getByRole('status')).toContainText(
    '1 ready to import, 1 already in Lyra or repeated, 1 with problems',
  );
  expect(sent[0]).toEqual({
    commit: false,
    rows: [
      {
        firstName: 'Maria',
        lastName: 'Gonzalez',
        email: 'maria@example.com',
        phone: '(704) 555-0181',
        service: 'HVAC',
      },
      { firstName: '', lastName: 'Nobody', email: 'bad', phone: '', service: 'HVAC' },
      {
        firstName: 'Priya',
        lastName: 'Shah',
        email: 'priya@example.com',
        phone: '',
        service: 'Lawn',
      },
    ],
  });
  const rows = page.getByRole('region', { name: 'Rows' });
  await expect(rows.getByRole('row', { name: /Nobody/ })).toContainText(
    'Skipped: First name is required',
  );
  await expect(rows.getByRole('row', { name: /Priya Shah/ })).toContainText(
    'Skipped: same as Priya Shah (already in Lyra)',
  );

  await page.getByRole('button', { name: 'Import 1 row' }).click();
  await expect(page.getByRole('status')).toContainText('Imported 1 row.');
  expect(sent[1]!.commit).toBe(true);
  await expect(page.getByRole('link', { name: 'See them in leads' })).toBeVisible();
});

test('a file without data rows is refused', async ({ page, context }) => {
  await context.addCookies([
    { name: 'connect.sid', value: 's', url: 'http://127.0.0.1:4173', httpOnly: true },
  ]);
  await context.route('**/api/auth/me', (r) => r.fulfill({ json: { user: manager } }));
  await page.goto('/import?kind=accounts');
  await expect(page.getByRole('heading', { name: 'Import accounts' })).toBeVisible();
  await page.getByLabel('CSV file').setInputFiles({
    name: 'empty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name,City\n'),
  });
  await expect(page.getByRole('alert')).toHaveText(
    'That file needs a header row and at least one row of data.',
  );
});
