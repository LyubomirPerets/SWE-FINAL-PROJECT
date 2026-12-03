import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { seed } from '../src/db/seed.js';

// Matches SEED_PASSWORD in src/db/seed.ts.
const SEED_PASSWORD = 'Password123!';
const app = createApp();

async function count(table: 'users' | 'customers' | 'jobs'): Promise<number> {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}

beforeEach(async () => {
  await pool.query('TRUNCATE users, customers, accounts, "session" RESTART IDENTITY CASCADE');
  // seed() logs progress; keep the test output clean.
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(async () => {
  vi.restoreAllMocks();
  await closePool();
});

// The README promises `npm run db:seed` is safe to run twice. These tests prove it.
describe('db seed', () => {
  it('creates the four sample users with the right roles', async () => {
    await seed();
    const { rows } = await pool.query('SELECT email, role FROM users ORDER BY email');
    expect(rows).toEqual([
      { email: 'associate2@example.com', role: 'associate' },
      { email: 'associate@example.com', role: 'associate' },
      { email: 'manager@example.com', role: 'manager' },
      { email: 'technician@example.com', role: 'technician' },
    ]);
  });

  it('seed users can log in', async () => {
    await seed();
    for (const email of [
      'manager@example.com',
      'associate@example.com',
      'associate2@example.com',
      'technician@example.com',
    ]) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email, password: SEED_PASSWORD });
      expect(res.status, email).toBe(200);
      expect(res.body.user.email).toBe(email);
    }
  });

  it('running seed twice does not duplicate users or customers', async () => {
    await seed();
    const users = await count('users');
    const customers = await count('customers');
    expect(users).toBe(4);
    expect(customers).toBeGreaterThan(0);

    const jobs = await count('jobs');
    expect(jobs).toBe(5);

    await seed();
    expect(await count('users')).toBe(users);
    expect(await count('customers')).toBe(customers);
    expect(await count('jobs')).toBe(jobs);
  });

  it('skips sample customers whose name already exists and adds the rest', async () => {
    // How many customers a seed adds to an empty table.
    await seed();
    const fullSet = await count('customers');
    await pool.query('TRUNCATE customers RESTART IDENTITY CASCADE');

    await pool.query(
      `INSERT INTO customers (first_name, last_name, phone, notes)
       VALUES ('Dana', 'Whitfield', '555-9999', 'added by hand')`,
    );
    await seed();

    const { rows } = await pool.query(
      `SELECT phone, notes FROM customers WHERE first_name = 'Dana' AND last_name = 'Whitfield'`,
    );
    // The hand-added row is kept as-is, not duplicated or overwritten.
    expect(rows).toEqual([{ phone: '555-9999', notes: 'added by hand' }]);
    // Every other sample customer was still added.
    expect(await count('customers')).toBe(fullSet);
  });
});
