import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, customers, "session" RESTART IDENTITY CASCADE');
  await pool.query(
    `INSERT INTO customers (first_name, last_name, email, phone, status, service)
     VALUES ('Old', 'Lead', 'old@example.com', '704-555-0100', 'lead', 'hvac')`,
  );
  const a = await pool.query(
    `INSERT INTO accounts (name, address_1) VALUES ('Acme Corp', '1 Main St') RETURNING id`,
  );
  await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, email_address)
     VALUES ($1, 'Wile', 'Coyote', 'wile@acme.test')`,
    [a.rows[0].id],
  );
});

afterAll(async () => {
  await closePool();
});

const leadRows = [
  { firstName: 'Dana', lastName: 'Whitfield', email: 'dana@example.com', service: 'garage door' },
  { firstName: 'Luis', lastName: 'Ortega', phone: '(704) 555-0100', service: 'HVAC' },
  { firstName: 'Dana', lastName: 'Again', email: 'DANA@example.com' },
  { firstName: '', lastName: 'Nobody', email: 'not-an-email' },
  {
    firstName: 'Pat',
    lastName: 'Lee',
    phone: '7045550199',
    status: 'Opportunity',
    service: 'Tree',
    followUpDate: '1/5/2027',
  },
];

describe('importing leads', () => {
  it('previews without saving, then imports only the good rows', async () => {
    const office = await loginAs(app, 'associate');
    const preview = await office.post('/api/import/leads').send({ rows: leadRows });
    expect(preview.status).toBe(200);
    expect(preview.body.imported).toBe(0);
    expect(preview.body.results).toEqual([
      { row: 1, status: 'ok' },
      { row: 2, status: 'duplicate', duplicateOf: 'Old Lead (already in Lyra)' },
      { row: 3, status: 'duplicate', duplicateOf: 'Dana Whitfield (row 1)' },
      {
        row: 4,
        status: 'invalid',
        errors: {
          firstName: 'First name is required',
          email: 'Enter an email like name@example.com',
        },
      },
      { row: 5, status: 'ok' },
    ]);
    expect((await pool.query('SELECT count(*)::int AS n FROM customers')).rows[0].n).toBe(1);

    const done = await office.post('/api/import/leads').send({ rows: leadRows, commit: true });
    expect(done.body.imported).toBe(2);
    const { rows } = await pool.query(
      `SELECT first_name, service, status, follow_up_date::text AS f FROM customers
        WHERE first_name IN ('Dana', 'Pat') ORDER BY id`,
    );
    expect(rows).toEqual([
      { first_name: 'Dana', service: 'garage_door', status: 'lead', f: null },
      { first_name: 'Pat', service: 'tree', status: 'opportunity', f: '2027-01-05' },
    ]);
    const history = await pool.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action = 'created' AND entity = 'customer'`,
    );
    expect(history.rows[0].n).toBe(2);
  });
});

describe('importing accounts', () => {
  it('creates accounts with their first contact and skips duplicates', async () => {
    const office = await loginAs(app, 'manager');
    const rows = [
      {
        name: 'Bluebird Bookshop',
        isBusiness: 'yes',
        address1: '9 Elm St',
        city: 'Gastonia',
        contactFirstName: 'Bea',
        contactLastName: 'Bird',
        contactEmail: 'bea@bluebird.test',
        contactPhone: '704-555-0123',
      },
      { name: 'ACME CORP', address1: '1 main st' },
      { name: 'Roadrunner LLC', contactFirstName: 'Wile', contactEmail: 'WILE@acme.test' },
      { name: 'Roadrunner LLC', contactFirstName: 'Road', contactLastName: 'Runner' },
    ];
    const res = await office.post('/api/import/accounts').send({ rows, commit: true });
    expect(res.body.results).toEqual([
      { row: 1, status: 'imported', id: expect.any(Number) },
      { row: 2, status: 'duplicate', duplicateOf: 'Acme Corp (already in Lyra)' },
      { row: 3, status: 'invalid', errors: { contactLastName: 'Contact last name is required' } },
      { row: 4, status: 'imported', id: expect.any(Number) },
    ]);
    const { rows: made } = await pool.query(
      `SELECT a.name, a.is_business, c.first_name, c.phone, c.city FROM accounts a
         LEFT JOIN contacts c ON c.account_id = a.id WHERE a.id = $1`,
      [res.body.results[0].id],
    );
    expect(made).toEqual([
      {
        name: 'Bluebird Bookshop',
        is_business: true,
        first_name: 'Bea',
        phone: '704-555-0123',
        city: 'Gastonia',
      },
    ]);
  });

  it('is for the office, and only knows leads and accounts', async () => {
    const tech = await loginAs(app, 'technician');
    expect((await tech.post('/api/import/leads').send({ rows: leadRows })).status).toBe(403);
    const office = await loginAs(app, 'associate');
    expect((await office.post('/api/import/jobs').send({ rows: leadRows })).status).toBe(400);
    expect((await office.post('/api/import/leads').send({ rows: [] })).status).toBe(400);
  });
});
