import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();

const homeowner = {
  firstName: 'Pat',
  lastName: 'Homeowner',
  phone: '555-0100',
  address: '12 Elm St, Springfield',
  service: 'garage_door',
};

beforeEach(async () => {
  await pool.query('TRUNCATE users, customers, accounts, "session" RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await closePool();
});

describe('customers API', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/customers')).status).toBe(401);
  });

  it('creates a customer with defaults and records who created it', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent.post('/api/customers').send(homeowner);
    expect(res.status).toBe(201);
    expect(res.body.customer).toMatchObject({
      ...homeowner,
      id: 1,
      email: null,
      status: 'lead',
      preferredContact: 'text',
      followUpDate: null,
      createdBy: 1,
    });
  });

  it('lists, reads, updates, and deletes a customer', async () => {
    const agent = await loginAs(app, 'manager');
    const { body } = await agent.post('/api/customers').send(homeowner);
    const id = body.customer.id;

    const list = await agent.get('/api/customers');
    expect(list.status).toBe(200);
    expect(list.body.customers).toHaveLength(1);

    const one = await agent.get(`/api/customers/${id}`);
    expect(one.body.customer.firstName).toBe('Pat');

    const updated = await agent
      .patch(`/api/customers/${id}`)
      .send({ status: 'opportunity', followUpDate: '2027-04-01', notes: 'Spring replaced' });
    expect(updated.status).toBe(200);
    expect(updated.body.customer).toMatchObject({
      status: 'opportunity',
      followUpDate: '2027-04-01',
      notes: 'Spring replaced',
      phone: '555-0100',
    });

    expect((await agent.delete(`/api/customers/${id}`)).status).toBe(204);
    expect((await agent.get(`/api/customers/${id}`)).status).toBe(404);
  });

  it('treats empty strings from forms as cleared fields', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent
      .post('/api/customers')
      .send({ ...homeowner, email: '', address: '', followUpDate: '' });
    expect(res.status).toBe(201);
    expect(res.body.customer).toMatchObject({ email: null, address: null, followUpDate: null });
  });

  it('requires an email or a phone number on create', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent.post('/api/customers').send({ firstName: 'Pat', lastName: 'H' });
    expect(res.status).toBe(400);
    expect(res.body.details.phone).toBeDefined();
  });

  it('refuses an update that removes the last contact method', async () => {
    const agent = await loginAs(app, 'associate');
    const { body } = await agent.post('/api/customers').send(homeowner);
    const res = await agent.patch(`/api/customers/${body.customer.id}`).send({ phone: '' });
    expect(res.status).toBe(400);
    expect(res.body.details.phone).toBeDefined();
  });

  it('rejects unknown service, status, and bad dates', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent
      .post('/api/customers')
      .send({ ...homeowner, service: 'roofing', status: 'vip', followUpDate: '11/05/2026' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details)).toEqual(
      expect.arrayContaining(['service', 'status', 'followUpDate']),
    );
  });

  it('returns 404 for a missing customer and 400 for a bad id', async () => {
    const agent = await loginAs(app, 'associate');
    expect((await agent.get('/api/customers/999')).status).toBe(404);
    expect((await agent.patch('/api/customers/999').send({ notes: 'x' })).status).toBe(404);
    expect((await agent.delete('/api/customers/999')).status).toBe(404);
    expect((await agent.get('/api/customers/abc')).status).toBe(400);
  });

  it('lets technicians read but not create, edit, or delete customers', async () => {
    const office = await loginAs(app, 'associate');
    const { body } = await office.post('/api/customers').send(homeowner);
    const id = body.customer.id;

    const tech = await loginAs(app, 'technician');
    expect((await tech.get('/api/customers')).body.customers).toHaveLength(1);
    expect((await tech.get(`/api/customers/${id}`)).status).toBe(200);
    expect((await tech.post('/api/customers').send(homeowner)).status).toBe(403);
    expect((await tech.patch(`/api/customers/${id}`).send({ notes: 'x' })).status).toBe(403);
    expect((await tech.delete(`/api/customers/${id}`)).status).toBe(403);
  });
});

describe('converting a customer', () => {
  async function opportunity(agent: Awaited<ReturnType<typeof loginAs>>) {
    const { body } = await agent
      .post('/api/customers')
      .send({ ...homeowner, email: 'pat@example.com', status: 'opportunity' });
    return body.customer.id as number;
  }

  it('creates an account and a contact, and marks the customer converted', async () => {
    const agent = await loginAs(app, 'associate');
    const id = await opportunity(agent);

    const res = await agent.post(`/api/customers/${id}/convert`);
    expect(res.status).toBe(200);
    expect(res.body.customer).toMatchObject({ status: 'converted', accountId: res.body.accountId });
    expect(res.body.customer.convertedAt).toEqual(expect.any(String));

    const account = await pool.query(
      'SELECT is_business, name, address_1 FROM accounts WHERE id = $1',
      [res.body.accountId],
    );
    expect(account.rows[0]).toEqual({
      is_business: false,
      name: 'Pat Homeowner',
      address_1: '12 Elm St, Springfield',
    });
    const contact = await pool.query(
      'SELECT account_id, first_name, phone, email_address FROM contacts WHERE id = $1',
      [res.body.contactId],
    );
    expect(contact.rows[0]).toEqual({
      account_id: String(res.body.accountId),
      first_name: 'Pat',
      phone: '555-0100',
      email_address: 'pat@example.com',
    });
  });

  it('can attach to an existing account instead of creating one', async () => {
    const agent = await loginAs(app, 'associate');
    const id = await opportunity(agent);
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO accounts (is_business, name) VALUES (true, 'Acme Corp') RETURNING id",
    );
    const accountId = Number(rows[0]!.id);

    const res = await agent.post(`/api/customers/${id}/convert`).send({ accountId });
    expect(res.status).toBe(200);
    expect(res.body.accountId).toBe(accountId);
    expect((await pool.query('SELECT count(*)::int AS n FROM accounts')).rows[0].n).toBe(1);
  });

  it('only converts opportunities, and only once', async () => {
    const agent = await loginAs(app, 'associate');
    const { body } = await agent.post('/api/customers').send(homeowner);
    expect((await agent.post(`/api/customers/${body.customer.id}/convert`)).status).toBe(409);

    const id = await opportunity(agent);
    expect((await agent.post(`/api/customers/${id}/convert`)).status).toBe(200);
    expect((await agent.post(`/api/customers/${id}/convert`)).status).toBe(409);
    expect((await pool.query('SELECT count(*)::int AS n FROM accounts')).rows[0].n).toBe(1);
  });

  it("won't let clients set or undo 'converted' through create or PATCH", async () => {
    const agent = await loginAs(app, 'associate');
    const create = await agent.post('/api/customers').send({ ...homeowner, status: 'converted' });
    expect(create.status).toBe(400);

    const id = await opportunity(agent);
    await agent.post(`/api/customers/${id}/convert`);
    expect((await agent.patch(`/api/customers/${id}`).send({ status: 'lead' })).status).toBe(409);
    // Other fields of a converted customer can still be edited.
    const notes = await agent.patch(`/api/customers/${id}`).send({ notes: 'Repeat customer' });
    expect(notes.status).toBe(200);
    expect(notes.body.customer.status).toBe('converted');
  });

  it('returns 400 for an unknown account, 404 for an unknown customer, 403 for technicians', async () => {
    const agent = await loginAs(app, 'associate');
    const id = await opportunity(agent);
    const bad = await agent.post(`/api/customers/${id}/convert`).send({ accountId: 999 });
    expect(bad.status).toBe(400);
    expect(bad.body.details.accountId).toBeDefined();
    expect((await agent.get(`/api/customers/${id}`)).body.customer.status).toBe('opportunity');

    expect((await agent.post('/api/customers/999/convert')).status).toBe(404);
    const tech = await loginAs(app, 'technician');
    expect((await tech.post(`/api/customers/${id}/convert`)).status).toBe(403);
  });
});

describe('customers API: more coverage', () => {
  // GET /api/customers. Create 3 customers, then check the newest is first (ORDER BY created_at DESC).
  it('lists customers newest first', async () => {
    const agent = await loginAs(app, 'associate');
    for (const firstName of ['First', 'Second', 'Third']) {
      await agent.post('/api/customers').send({ ...homeowner, firstName });
    }
    const res = await agent.get('/api/customers');
    expect(res.status).toBe(200);
    expect(res.body.customers.map((c: { firstName: string }) => c.firstName)).toEqual([
      'Third',
      'Second',
      'First',
    ]);
  });

  // Technicians can GET the list too. The tests above only check GET /:id for them.
  it('lets technicians list customers', async () => {
    const office = await loginAs(app, 'associate');
    await office.post('/api/customers').send(homeowner);

    const tech = await loginAs(app, 'technician');
    const res = await tech.get('/api/customers');
    expect(res.status).toBe(200);
    expect(res.body.customers).toHaveLength(1);
    expect(res.body.customers[0].firstName).toBe(homeowner.firstName);
  });

  // PATCH with only { notes } must leave firstName, phone, service, etc. exactly as they were.
  it('PATCH changes only the fields that were sent', async () => {
    const agent = await loginAs(app, 'manager');
    const { body } = await agent.post('/api/customers').send(homeowner);
    const before = body.customer;

    const res = await agent.patch(`/api/customers/${before.id}`).send({ notes: 'Call after 5pm' });
    expect(res.status).toBe(200);
    // Everything except notes (and the updatedAt timestamp) must be exactly as before.
    expect(res.body.customer).toEqual({
      ...before,
      notes: 'Call after 5pm',
      updatedAt: res.body.customer.updatedAt,
    });
  });

  // updatedAt should move forward after a PATCH, and createdAt should not change.
  it('PATCH updates updatedAt but not createdAt', async () => {
    const agent = await loginAs(app, 'manager');
    const { body } = await agent.post('/api/customers').send(homeowner);
    const id = body.customer.id;
    // Backdate the row so the PATCH can't land in the same millisecond as the insert.
    await pool.query(
      `UPDATE customers SET created_at = now() - interval '1 hour',
         updated_at = now() - interval '1 hour' WHERE id = $1`,
      [id],
    );
    const before = (await agent.get(`/api/customers/${id}`)).body.customer;

    const res = await agent.patch(`/api/customers/${id}`).send({ notes: 'touched' });
    expect(res.status).toBe(200);
    expect(res.body.customer.createdAt).toBe(before.createdAt);
    expect(Date.parse(res.body.customer.updatedAt)).toBeGreaterThan(Date.parse(before.updatedAt));
  });

  // PATCH {} (empty body) returns 200 with the unchanged customer, and 404 for a missing id.
  it('PATCH with an empty body is a no-op', async () => {
    const agent = await loginAs(app, 'manager');
    const { body } = await agent.post('/api/customers').send(homeowner);

    const res = await agent.patch(`/api/customers/${body.customer.id}`).send({});
    expect(res.status).toBe(200);
    expect(res.body.customer).toEqual(body.customer);

    expect((await agent.patch('/api/customers/9999').send({})).status).toBe(404);
  });

  // Fields the API doesn't accept (id, createdBy, createdAt) must be ignored, not written.
  // e.g. PATCH { id: 999, createdBy: 123, notes: 'x' } → id and createdBy unchanged.
  it('ignores id, createdBy and createdAt in the request body', async () => {
    const agent = await loginAs(app, 'manager');
    const { body } = await agent.post('/api/customers').send(homeowner);
    const before = body.customer;

    const res = await agent.patch(`/api/customers/${before.id}`).send({
      id: 999,
      createdBy: 123,
      createdAt: '2000-01-01T00:00:00.000Z',
      notes: 'x',
    });
    expect(res.status).toBe(200);
    expect(res.body.customer).toMatchObject({
      id: before.id,
      createdBy: before.createdBy,
      createdAt: before.createdAt,
      notes: 'x',
    });
    expect((await agent.get('/api/customers/999')).status).toBe(404);
  });

  // Limits in src/modules/customers/customers.schema.ts: firstName/lastName 100 chars,
  // phone 50, address 300, notes 5000. One over → 400 with details.<field>. Exactly at → 201.
  it('enforces max lengths on text fields', async () => {
    const agent = await loginAs(app, 'associate');
    const limits = { firstName: 100, lastName: 100, phone: 50, address: 300, notes: 5000 };
    for (const [field, max] of Object.entries(limits)) {
      const over = await agent
        .post('/api/customers')
        .send({ ...homeowner, [field]: '9'.repeat(max + 1) });
      expect(over.status, `${field} over the limit`).toBe(400);
      expect(over.body.details[field], field).toBeDefined();

      const atMax = await agent
        .post('/api/customers')
        .send({ ...homeowner, [field]: '9'.repeat(max) });
      expect(atMax.status, `${field} at the limit`).toBe(201);
      expect(atMax.body.customer[field]).toHaveLength(max);
    }
  });

  // email: 'not-an-email' → 400 and details.email contains 'Enter an email like name@example.com'.
  it('rejects an invalid email with a readable message', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent.post('/api/customers').send({ ...homeowner, email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.details.email).toContain('Enter an email like name@example.com');
  });

  // '  Pat  ' should be stored as 'Pat' (the schema uses .trim()).
  it('trims whitespace from names and email', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent.post('/api/customers').send({
      ...homeowner,
      firstName: '  Pat  ',
      lastName: ' Homeowner\t',
      email: '  pat@example.com ',
    });
    expect(res.status).toBe(201);

    const stored = (await agent.get(`/api/customers/${res.body.customer.id}`)).body.customer;
    expect(stored).toMatchObject({
      firstName: 'Pat',
      lastName: 'Homeowner',
      email: 'pat@example.com',
    });
  });

  // notes: "Robert'); DROP TABLE customers;--" is stored and returned exactly as typed,
  // and the customers table still exists afterwards (we use parameterized queries).
  it('stores SQL-looking text literally', async () => {
    const agent = await loginAs(app, 'associate');
    const notes = "Robert'); DROP TABLE customers;--";
    const res = await agent.post('/api/customers').send({ ...homeowner, notes });
    expect(res.status).toBe(201);
    expect(res.body.customer.notes).toBe(notes);

    const stored = (await agent.get(`/api/customers/${res.body.customer.id}`)).body.customer;
    expect(stored.notes).toBe(notes);
    const { rows } = await pool.query("SELECT to_regclass('public.customers') AS t");
    expect(rows[0].t).toBe('customers');
  });

  // DELETE the same id twice: first 204, second 404.
  it('deleting an already-deleted customer returns 404', async () => {
    const agent = await loginAs(app, 'manager');
    const { body } = await agent.post('/api/customers').send(homeowner);
    const id = body.customer.id;

    expect((await agent.delete(`/api/customers/${id}`)).status).toBe(204);
    expect((await agent.delete(`/api/customers/${id}`)).status).toBe(404);
  });
});
