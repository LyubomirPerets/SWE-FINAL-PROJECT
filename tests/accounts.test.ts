import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { loginAs } from './helpers.js';

const app = createApp();

beforeEach(async () => {
  // CASCADE also empties contacts, files, account_services and interaction_log.
  await pool.query('TRUNCATE users, accounts, services, "session" RESTART IDENTITY CASCADE');
});

afterAll(async () => {
  await closePool();
});

type Agent = Awaited<ReturnType<typeof loginAs>>;

async function makeAccount(agent: Agent, name = 'Acme Corp') {
  const res = await agent
    .post('/api/accounts')
    .send({ name, isBusiness: true, city: 'Phoenix', state: 'AZ' });
  expect(res.status).toBe(201);
  return res.body.account as { id: number };
}

async function makeContact(agent: Agent, accountId: number) {
  const res = await agent
    .post('/api/contacts')
    .send({ accountId, firstName: 'Ann', lastName: 'Smith', emailAddress: 'ann@acme.example' });
  expect(res.status).toBe(201);
  return res.body.contact as { id: number };
}

describe('every new route requires login', () => {
  it.each([
    '/api/accounts',
    '/api/contacts',
    '/api/services',
    '/api/files?accountId=1',
    '/api/interactions?accountId=1',
  ])('GET %s', async (path) => {
    expect((await request(app).get(path)).status).toBe(401);
  });
});

describe('accounts API', () => {
  it('creates, lists, reads, updates and deletes an account', async () => {
    const agent = await loginAs(app, 'associate');
    const created = await agent.post('/api/accounts').send({ name: 'Jane Doe', address2: '' });
    expect(created.status).toBe(201);
    expect(created.body.account).toMatchObject({
      id: 1,
      name: 'Jane Doe',
      isBusiness: false,
      address2: null,
      contactCount: 0,
      services: [],
    });

    expect((await agent.get('/api/accounts')).body.accounts).toHaveLength(1);

    const updated = await agent.patch('/api/accounts/1').send({ city: 'Denver' });
    expect(updated.body.account).toMatchObject({ name: 'Jane Doe', city: 'Denver' });

    expect((await agent.delete('/api/accounts/1')).status).toBe(204);
    expect((await agent.get('/api/accounts/1')).status).toBe(404);
  });

  it('requires a name', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent.post('/api/accounts').send({ name: '  ' });
    expect(res.status).toBe(400);
    expect(res.body.details.name).toBeDefined();
  });

  it('sets the services an account subscribes to', async () => {
    const agent = await loginAs(app, 'manager');
    const { id } = await makeAccount(agent);
    const basic = (await agent.post('/api/services').send({ name: 'Basic', price: 29 })).body
      .service;
    const support = (await agent.post('/api/services').send({ name: 'Support', price: '19.99' }))
      .body.service;

    let res = await agent
      .put(`/api/accounts/${id}/services`)
      .send({ serviceIds: [basic.id, support.id, basic.id] });
    expect(res.status).toBe(200);
    expect(res.body.account.services.map((s: { name: string }) => s.name)).toEqual([
      'Basic',
      'Support',
    ]);

    res = await agent.put(`/api/accounts/${id}/services`).send({ serviceIds: [support.id] });
    expect(res.body.account.services).toEqual([{ id: support.id, name: 'Support', price: 19.99 }]);

    res = await agent.put(`/api/accounts/${id}/services`).send({ serviceIds: [999] });
    expect(res.status).toBe(400);
    expect(res.body.details.serviceIds).toBeDefined();
    expect((await agent.put('/api/accounts/999/services').send({ serviceIds: [] })).status).toBe(
      404,
    );
  });

  it('deleting an account removes its contacts, files and interactions', async () => {
    const agent = await loginAs(app, 'associate');
    const { id } = await makeAccount(agent);
    const contact = await makeContact(agent, id);
    await agent.post('/api/interactions').send({ contactId: contact.id, type: 'call' });
    await agent
      .post('/api/files')
      .send({ accountId: id, fileName: 'a.pdf', url: 'https://example.com/a.pdf' });

    expect((await agent.delete(`/api/accounts/${id}`)).status).toBe(204);
    const { rows } = await pool.query(`SELECT
      (SELECT count(*) FROM contacts) + (SELECT count(*) FROM files)
      + (SELECT count(*) FROM interaction_log) AS n`);
    expect(Number(rows[0].n)).toBe(0);
  });
});

describe('account terms', () => {
  const today = () => new Date().toISOString().slice(0, 10);

  it('stores status and term dates, and validates their order', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent
      .post('/api/accounts')
      .send({ name: 'Acme', startDate: '2026-01-01', endDate: '2099-12-31' });
    expect(res.body.account).toMatchObject({
      status: 'new',
      startDate: '2026-01-01',
      endDate: '2099-12-31',
    });
    const id = res.body.account.id;

    const bad = await agent
      .post('/api/accounts')
      .send({ name: 'X', startDate: '2026-05-01', endDate: '2026-04-01' });
    expect(bad.status).toBe(400);
    expect(bad.body.details.endDate).toBeDefined();
    // One date against the stored one is checked by the database.
    const badPatch = await agent.patch(`/api/accounts/${id}`).send({ endDate: '2025-01-01' });
    expect(badPatch.status).toBe(400);
    expect(badPatch.body.details.endDate).toBeDefined();

    const renamed = await agent.patch(`/api/accounts/${id}`).send({ status: 'renewed' });
    expect(renamed.body.account.status).toBe('renewed');
    expect((await agent.post('/api/accounts').send({ name: 'Y', status: 'active' })).status).toBe(
      400,
    );
  });

  it('reports an account as expired once its end date has passed', async () => {
    const agent = await loginAs(app, 'associate');
    const res = await agent
      .post('/api/accounts')
      .send({ name: 'Old', status: 'renewed', startDate: '2024-01-01', endDate: '2024-12-31' });
    expect(res.body.account.status).toBe('expired');
  });

  it('renews from today when expired, or from the day after the current term ends', async () => {
    const agent = await loginAs(app, 'manager');
    const expired = (
      await agent
        .post('/api/accounts')
        .send({ name: 'Old', startDate: '2024-01-01', endDate: '2024-12-31' })
    ).body.account;
    let res = await agent.post(`/api/accounts/${expired.id}/renew`);
    expect(res.status).toBe(200);
    expect(res.body.account).toMatchObject({ status: 'renewed', startDate: today() });

    const current = (
      await agent
        .post('/api/accounts')
        .send({ name: 'Current', startDate: '2026-01-01', endDate: '2099-06-30' })
    ).body.account;
    res = await agent.post(`/api/accounts/${current.id}/renew`);
    expect(res.body.account).toMatchObject({
      status: 'renewed',
      startDate: '2099-07-01',
      endDate: '2100-06-30',
    });

    expect((await agent.post('/api/accounts/999/renew')).status).toBe(404);
    const tech = await loginAs(app, 'technician');
    expect((await tech.post(`/api/accounts/${current.id}/renew`)).status).toBe(403);
  });
});

describe('contacts API', () => {
  it('creates, filters by account, updates and deletes contacts', async () => {
    const agent = await loginAs(app, 'associate');
    const acme = await makeAccount(agent, 'Acme Corp');
    const globex = await makeAccount(agent, 'Globex');
    const ann = await makeContact(agent, acme.id);
    await agent.post('/api/contacts').send({ accountId: globex.id, firstName: 'C', lastName: 'L' });

    expect((await agent.get('/api/contacts')).body.contacts).toHaveLength(2);
    const acmeOnly = (await agent.get(`/api/contacts?accountId=${acme.id}`)).body.contacts;
    expect(acmeOnly).toEqual([expect.objectContaining({ id: ann.id, accountName: 'Acme Corp' })]);
    expect((await agent.get(`/api/accounts/${acme.id}`)).body.account.contactCount).toBe(1);

    const updated = await agent
      .patch(`/api/contacts/${ann.id}`)
      .send({ phone: '602-555-1001', accountId: globex.id });
    expect(updated.body.contact).toMatchObject({ phone: '602-555-1001', accountId: acme.id });

    expect((await agent.delete(`/api/contacts/${ann.id}`)).status).toBe(204);
    expect((await agent.get(`/api/contacts/${ann.id}`)).status).toBe(404);
  });

  it('rejects a missing account and a bad email', async () => {
    const agent = await loginAs(app, 'associate');
    let res = await agent
      .post('/api/contacts')
      .send({ accountId: 999, firstName: 'A', lastName: 'B' });
    expect(res.status).toBe(400);
    expect(res.body.details.accountId).toBeDefined();

    const { id } = await makeAccount(agent);
    res = await agent
      .post('/api/contacts')
      .send({ accountId: id, firstName: 'A', lastName: 'B', emailAddress: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.details.emailAddress).toBeDefined();
  });
});

describe('services API', () => {
  it('manages the catalog and protects services in use', async () => {
    const agent = await loginAs(app, 'manager');
    const res = await agent
      .post('/api/services')
      .send({ name: 'Onboarding', description: 'Setup', price: 149 });
    expect(res.status).toBe(201);
    expect(res.body.service).toMatchObject({ name: 'Onboarding', price: 149, accountCount: 0 });
    const id = res.body.service.id;

    expect((await agent.post('/api/services').send({ name: 'Onboarding', price: 1 })).status).toBe(
      409,
    );
    expect((await agent.post('/api/services').send({ name: 'X', price: -1 })).status).toBe(400);

    const patched = await agent.patch(`/api/services/${id}`).send({ price: 159.5 });
    expect(patched.body.service.price).toBe(159.5);

    const account = await makeAccount(agent);
    await agent.put(`/api/accounts/${account.id}/services`).send({ serviceIds: [id] });
    expect((await agent.get(`/api/services/${id}`)).body.service.accountCount).toBe(1);
    expect((await agent.delete(`/api/services/${id}`)).status).toBe(409);

    await agent.put(`/api/accounts/${account.id}/services`).send({ serviceIds: [] });
    expect((await agent.delete(`/api/services/${id}`)).status).toBe(204);
  });
});

describe('associate permissions', () => {
  it('can read the service catalog and assign services, but not change the catalog', async () => {
    const manager = await loginAs(app, 'manager');
    const service = (await manager.post('/api/services').send({ name: 'Basic', price: 1 })).body
      .service;

    const associate = await loginAs(app, 'associate');
    expect((await associate.get('/api/services')).status).toBe(200);
    expect((await associate.get(`/api/services/${service.id}`)).status).toBe(200);

    const { id } = await makeAccount(associate);
    const assigned = await associate
      .put(`/api/accounts/${id}/services`)
      .send({ serviceIds: [service.id] });
    expect(assigned.status).toBe(200);

    const forbidden = [
      () => associate.post('/api/services').send({ name: 'X', price: 1 }),
      () => associate.patch(`/api/services/${service.id}`).send({ price: 2 }),
      () => associate.delete(`/api/services/${service.id}`),
    ];
    for (const send of forbidden) expect((await send()).status).toBe(403);
  });
});

describe('files API', () => {
  it('records, lists, renames and deletes file links', async () => {
    const agent = await loginAs(app, 'associate');
    const { id } = await makeAccount(agent);
    const res = await agent
      .post('/api/files')
      .send({ accountId: id, fileName: 'contract.pdf', url: 'https://example.com/c.pdf' });
    expect(res.status).toBe(201);
    const fileId = res.body.file.id;

    expect((await agent.get(`/api/files?accountId=${id}`)).body.files).toHaveLength(1);
    expect((await agent.get('/api/files')).status).toBe(400);

    const patched = await agent.patch(`/api/files/${fileId}`).send({ description: 'Signed' });
    expect(patched.body.file).toMatchObject({ fileName: 'contract.pdf', description: 'Signed' });

    expect((await agent.delete(`/api/files/${fileId}`)).status).toBe(204);
  });

  it('only accepts http(s) links', async () => {
    const agent = await loginAs(app, 'associate');
    const { id } = await makeAccount(agent);
    const res = await agent
      .post('/api/files')
      .send({ accountId: id, fileName: 'x', url: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
    expect(res.body.details.url).toBeDefined();
  });
});

describe('interactions API', () => {
  it('logs interactions and lists them by account or contact, newest first', async () => {
    const agent = await loginAs(app, 'associate');
    const { id } = await makeAccount(agent);
    const contact = await makeContact(agent, id);
    await agent.post('/api/interactions').send({ contactId: contact.id, type: 'call', notes: 'A' });
    const second = await agent
      .post('/api/interactions')
      .send({ contactId: contact.id, type: 'email', notes: 'B' });
    expect(second.status).toBe(201);
    expect(second.body.interaction).toMatchObject({ contactName: 'Ann Smith', accountId: id });

    const byAccount = (await agent.get(`/api/interactions?accountId=${id}`)).body.interactions;
    expect(byAccount.map((i: { notes: string }) => i.notes)).toEqual(['B', 'A']);
    const byContact = await agent.get(`/api/interactions?contactId=${contact.id}`);
    expect(byContact.body.interactions).toHaveLength(2);

    expect((await agent.get('/api/interactions')).status).toBe(400);
    expect(
      (await agent.post('/api/interactions').send({ contactId: contact.id, type: 'fax' })).status,
    ).toBe(400);
    expect(
      (await agent.post('/api/interactions').send({ contactId: 999, type: 'call' })).status,
    ).toBe(400);
  });
});

describe('technician permissions', () => {
  it('can read everything and log interactions, but not change anything else', async () => {
    const office = await loginAs(app, 'associate');
    const { id } = await makeAccount(office);
    const contact = await makeContact(office, id);
    const manager = await loginAs(app, 'manager');
    const service = (await manager.post('/api/services').send({ name: 'Basic', price: 1 })).body
      .service;
    const file = (
      await office
        .post('/api/files')
        .send({ accountId: id, fileName: 'f', url: 'https://example.com/f' })
    ).body.file;

    const tech = await loginAs(app, 'technician');
    for (const path of [
      '/api/accounts',
      `/api/accounts/${id}`,
      '/api/contacts',
      '/api/services',
      `/api/files?accountId=${id}`,
      `/api/interactions?accountId=${id}`,
    ]) {
      expect((await tech.get(path)).status, path).toBe(200);
    }

    const logged = await tech
      .post('/api/interactions')
      .send({ contactId: contact.id, type: 'visit' });
    expect(logged.status).toBe(201);

    const forbidden = [
      () => tech.post('/api/accounts').send({ name: 'X' }),
      () => tech.patch(`/api/accounts/${id}`).send({ name: 'X' }),
      () => tech.delete(`/api/accounts/${id}`),
      () => tech.put(`/api/accounts/${id}/services`).send({ serviceIds: [] }),
      () => tech.post('/api/contacts').send({ accountId: id, firstName: 'A', lastName: 'B' }),
      () => tech.patch(`/api/contacts/${contact.id}`).send({ phone: '1' }),
      () => tech.delete(`/api/contacts/${contact.id}`),
      () => tech.post('/api/services').send({ name: 'X', price: 1 }),
      () => tech.patch(`/api/services/${service.id}`).send({ price: 2 }),
      () => tech.delete(`/api/services/${service.id}`),
      () => tech.post('/api/files').send({ accountId: id, fileName: 'f', url: 'https://e.com' }),
      () => tech.patch(`/api/files/${file.id}`).send({ fileName: 'g' }),
      () => tech.delete(`/api/files/${file.id}`),
      () => tech.delete(`/api/interactions/${logged.body.interaction.id}`),
    ];
    // Build and send one at a time: each supertest request opens its own server.
    for (const send of forbidden) expect((await send()).status).toBe(403);
  });
});
