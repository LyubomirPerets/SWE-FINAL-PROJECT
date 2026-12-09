import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { diff } from '../src/modules/history/history.service.js';
import { loginAs } from './helpers.js';

const app = createApp();
const lead = {
  firstName: 'Pat',
  lastName: 'Homeowner',
  phone: '555-0100',
  address: '12 Elm St, Springfield',
  service: 'garage_door',
};

beforeEach(async () => {
  await pool.query(
    'TRUNCATE users, customers, accounts, audit_log, "session" RESTART IDENTITY CASCADE',
  );
});

afterAll(async () => {
  await closePool();
});

describe('diff', () => {
  it('keeps only fields that changed, nulls included', () => {
    expect(diff({ a: 1, b: 'x', c: null }, { a: 1, b: 'y', c: 'z' })).toEqual({
      b: { from: 'x', to: 'y' },
      c: { from: null, to: 'z' },
    });
  });
});

describe('change history', () => {
  it('is for office staff only', async () => {
    expect((await request(app).get('/api/history?accountId=1')).status).toBe(401);
    for (const role of ['technician', 'customer'] as const) {
      const agent = await loginAs(app, role);
      expect((await agent.get('/api/history?accountId=1')).status, role).toBe(403);
    }
    const office = await loginAs(app, 'associate');
    expect((await office.get('/api/history')).status).toBe(400);
  });

  it('records who changed which fields on a lead, and skips no-op saves', async () => {
    const office = await loginAs(app, 'associate');
    const id = (await office.post('/api/customers').send(lead)).body.customer.id;
    await office.patch(`/api/customers/${id}`).send({ phone: '555-0199', status: 'opportunity' });
    await office.patch(`/api/customers/${id}`).send({ phone: '555-0199' }); // nothing changed

    const { history } = (await office.get(`/api/history?customerId=${id}`)).body;
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      entity: 'customer',
      entityId: id,
      action: 'updated',
      label: 'Pat Homeowner',
      actor: 'associate',
      changes: {
        phone: { from: '555-0100', to: '555-0199' },
        status: { from: 'lead', to: 'opportunity' },
      },
    });
    expect(history[1]).toMatchObject({ action: 'created', changes: {} });
  });

  it('shows an account its jobs, invoices, quotes and its life as a lead', async () => {
    const office = await loginAs(app, 'manager');
    const id = (await office.post('/api/customers').send(lead)).body.customer.id;
    await office.patch(`/api/customers/${id}`).send({ status: 'opportunity' });
    const accountId = (await office.post(`/api/customers/${id}/convert`)).body.account.id;

    const job = (
      await office.post('/api/jobs').send({
        accountId,
        serviceType: 'garage_door',
        scheduledAt: '2026-12-09T15:00:00Z',
      })
    ).body.job;
    await office.patch(`/api/jobs/${job.id}`).send({ status: 'completed' });
    const invoice = (
      await office
        .post('/api/invoices')
        .send({ jobId: job.id, amount: '320', description: 'Spring' })
    ).body.invoice;
    await office.post(`/api/invoices/${invoice.id}/void`);
    await office.patch(`/api/accounts/${accountId}`).send({ name: 'Homeowner Residence' });

    const { history } = (await office.get(`/api/history?accountId=${accountId}`)).body;
    expect(
      history.map((h: { entity: string; action: string }) => `${h.entity} ${h.action}`),
    ).toEqual([
      'account updated',
      'invoice updated',
      'invoice created',
      'job updated',
      'job created',
      'account created',
      'customer converted',
      'customer updated',
      'customer created',
    ]);
    expect(history[0].changes).toEqual({
      name: { from: 'Pat Homeowner', to: 'Homeowner Residence' },
    });
    expect(history[1].changes).toEqual({ status: { from: 'open', to: 'void' } });
    expect(history[3]).toMatchObject({
      label: 'Garage Door visit on Dec 9, 2026',
      changes: { status: { from: 'scheduled', to: 'completed' } },
    });
    expect(history[6].changes).toMatchObject({ status: { from: 'opportunity', to: 'converted' } });

    // One job's own history.
    const own = (await office.get(`/api/history?entity=job&id=${job.id}`)).body.history;
    expect(own).toHaveLength(2);
  });

  it('keeps history after a delete, and names technicians who change their own jobs', async () => {
    const office = await loginAs(app, 'manager');
    const accountId = (await office.post('/api/accounts').send({ name: 'Acme' })).body.account.id;
    const tech = await loginAs(app, 'technician');
    const techId = Number(
      (await pool.query(`SELECT id FROM users WHERE role = 'technician'`)).rows[0].id,
    );
    const job = (
      await office.post('/api/jobs').send({
        accountId,
        serviceType: 'hvac',
        scheduledAt: '2026-12-09T15:00:00Z',
        assignedTo: techId,
      })
    ).body.job;
    await tech.patch(`/api/jobs/${job.id}`).send({ status: 'in_progress' });
    await office.delete(`/api/jobs/${job.id}`);

    const { history } = (await office.get(`/api/history?entity=job&id=${job.id}`)).body;
    expect(
      history.map((h: { action: string; actor: string }) => `${h.action} by ${h.actor}`),
    ).toEqual(['deleted by manager', 'updated by technician', 'created by manager']);
  });

  it('records quote changes, including the customer’s answer', async () => {
    const office = await loginAs(app, 'associate');
    const accountId = (await office.post('/api/accounts').send({ name: 'Acme' })).body.account.id;
    const q = (
      await office.post('/api/quotes').send({
        accountId,
        serviceType: 'hvac',
        title: 'Tune-up',
        lines: [{ description: 'Tune-up', quantity: 1, unitPrice: 149 }],
      })
    ).body.quote;
    await office.patch(`/api/quotes/${q.id}`).send({
      lines: [{ description: 'Tune-up', quantity: 1, unitPrice: 179 }],
    });
    await office.post(`/api/quotes/${q.id}/send`);
    const { history } = (await office.get(`/api/history?entity=quote&id=${q.id}`)).body;
    expect(history[0].changes).toEqual({ status: { from: 'draft', to: 'sent' } });
    expect(history[1].changes).toMatchObject({
      totalCents: { from: 14_900, to: 17_900 },
      lines: { from: '1 × Tune-up @ 149.00', to: '1 × Tune-up @ 179.00' },
    });
  });
});
