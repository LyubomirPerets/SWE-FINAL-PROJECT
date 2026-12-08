import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { csvCell } from '../src/modules/exports/exports.service.js';
import { loginAs } from './helpers.js';

const app = createApp();
const BOM = String.fromCharCode(0xfeff);

/** Splits a simple CSV body (no newlines inside cells) into rows of cells. */
const rowsOf = (text: string) => text.replace(BOM, '').trim().split('\r\n');

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, customers, "session" RESTART IDENTITY CASCADE');
  const { rows } = await pool.query(
    `INSERT INTO accounts (name, city, state, is_business) VALUES ('Acme, Inc.', 'Charlotte', 'NC', true)
     RETURNING id`,
  );
  const accountId = rows[0].id;
  await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, email_address)
     VALUES ($1, 'Ana', 'Muñoz', 'ana@example.com')`,
    [accountId],
  );
  const job = await pool.query(
    `INSERT INTO jobs (account_id, service_type, scheduled_at, status)
     VALUES ($1, 'hvac', '2026-11-03T14:00:00Z', 'completed') RETURNING id`,
    [accountId],
  );
  await pool.query(
    `INSERT INTO invoices (job_id, amount_cents, description, status)
     VALUES ($1, 12345, 'Tune-up', 'open')`,
    [job.rows[0].id],
  );
  await pool.query(
    `INSERT INTO customers (first_name, last_name, phone, notes)
     VALUES ('Eve', 'Hacker', '555', '=HYPERLINK("http://evil")')`,
  );
});

afterAll(async () => {
  await closePool();
});

describe('CSV exports', () => {
  it('are for office staff only', async () => {
    expect((await request(app).get('/api/exports/accounts.csv')).status).toBe(401);
    for (const role of ['technician', 'customer'] as const) {
      const agent = await loginAs(app, role);
      expect((await agent.get('/api/exports/accounts.csv')).status, role).toBe(403);
    }
    const office = await loginAs(app, 'associate');
    expect((await office.get('/api/exports/passwords.csv')).status).toBe(400);
  });

  it('downloads each list as a dated CSV file', async () => {
    const office = await loginAs(app, 'manager');
    for (const name of ['accounts', 'leads', 'jobs', 'invoices']) {
      const res = await office.get(`/api/exports/${name}.csv`);
      expect(res.status, name).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/csv/);
      expect(res.headers['content-disposition']).toMatch(
        new RegExp(`attachment; filename="lyra-${name}-\\d{4}-\\d{2}-\\d{2}\\.csv"`),
      );
      expect(res.text.startsWith(BOM)).toBe(true);
    }
  });

  it('quotes commas, keeps accents, and formats times and money', async () => {
    const office = await loginAs(app, 'associate');
    const accounts = rowsOf((await office.get('/api/exports/accounts.csv')).text);
    expect(accounts[0]).toMatch(/^ID,Name,Type,/);
    expect(accounts[1]).toContain('"Acme, Inc.",Business');
    expect(accounts[1]).toContain('Ana Muñoz,ana@example.com');

    const jobs = rowsOf((await office.get('/api/exports/jobs.csv')).text);
    // 14:00 UTC on Nov 3 is 9:00 in New York.
    expect(jobs[1]).toContain('hvac,2026-11-03 09:00,completed');
    expect(jobs[1]).toContain('123.45,open');

    const invoices = rowsOf((await office.get('/api/exports/invoices.csv')).text);
    expect(invoices[1]).toContain('"Acme, Inc.",hvac,123.45,open,Tune-up');
  });

  it('defuses notes that a spreadsheet would run as a formula', async () => {
    const office = await loginAs(app, 'associate');
    const leads = (await office.get('/api/exports/leads.csv')).text;
    expect(leads).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell('-5 off')).toBe("'-5 off");
    expect(csvCell(-5)).toBe('-5');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
  });
});
