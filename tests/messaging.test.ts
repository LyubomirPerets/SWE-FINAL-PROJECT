import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { closePool, pool } from '../src/db/pool.js';
import { outbox } from '../src/lib/mailer.js';
import { smsOutbox } from '../src/lib/sms.js';
import { loginAs } from './helpers.js';

const app = createApp();
let accountId: number;
let contactId: number;
let leadId: number;

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, customers, "session" RESTART IDENTITY CASCADE');
  outbox.length = 0;
  smsOutbox.length = 0;
  const a = await pool.query(`INSERT INTO accounts (name) VALUES ('Jane Doe') RETURNING id`);
  accountId = Number(a.rows[0].id);
  const c = await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, phone, email_address)
     VALUES ($1, 'Jane', 'Doe', '(704) 555-0114', 'Jane@Example.com'),
            ($1, 'John', 'Doe', NULL, 'john@example.com') RETURNING id`,
    [accountId],
  );
  contactId = Number(c.rows[0].id);
  const l = await pool.query(
    `INSERT INTO customers (first_name, last_name, phone, email, status, service)
     VALUES ('Lee', 'Lead', '555', NULL, 'lead', 'plumbing') RETURNING id`,
  );
  leadId = Number(l.rows[0].id);
});

afterAll(async () => {
  await closePool();
});

describe('texting', () => {
  it('texts a contact in E.164 and logs it on the account', async () => {
    const office = await loginAs(app, 'associate');
    const res = await office
      .post('/api/messages/text')
      .send({ contactId, body: 'On our way, about 20 minutes out.' });
    expect(res.status).toBe(200);
    expect(res.body.sentTo).toBe('+17045550114');
    expect(smsOutbox).toEqual([{ to: '+17045550114', body: 'On our way, about 20 minutes out.' }]);
    expect(res.body.interaction).toMatchObject({
      type: 'text',
      notes: 'associate texted: On our way, about 20 minutes out.',
    });
  });

  it('refuses numbers it can’t text, and is for the office only', async () => {
    const office = await loginAs(app, 'associate');
    const bad = await office.post('/api/messages/text').send({ customerId: leadId, body: 'Hi' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('Lee Lead has no phone number we can text.');
    expect((await office.post('/api/messages/text').send({ body: 'Hi' })).status).toBe(400);
    expect(
      (await office.post('/api/messages/text').send({ contactId: 999, body: 'Hi' })).status,
    ).toBe(404);
    const tech = await loginAs(app, 'technician');
    expect((await tech.post('/api/messages/text').send({ contactId, body: 'Hi' })).status).toBe(
      403,
    );
    expect(smsOutbox).toEqual([]);
  });
});

describe('emailing a quote', () => {
  it('sends the lines and total to every contact with an email, and marks it sent', async () => {
    const office = await loginAs(app, 'associate');
    const { quote } = (
      await office.post('/api/quotes').send({
        accountId,
        serviceType: 'hvac',
        title: 'Heat pump install',
        validUntil: '2027-01-15',
        lines: [
          { description: '3-ton heat pump', quantity: 1, unitPrice: 4200 },
          { description: 'Labor (hours)', quantity: 6, unitPrice: 110 },
        ],
      })
    ).body;
    const res = await office.post(`/api/quotes/${quote.id}/email`);
    expect(res.status).toBe(200);
    expect(res.body.sentTo.sort()).toEqual(['jane@example.com', 'john@example.com']);
    expect(res.body.quote.status).toBe('sent');
    expect(outbox).toHaveLength(2);
    expect(outbox[0]!.subject).toBe('Your quote: Heat pump install (Q-0001)');
    expect(outbox[0]!.text).toContain('3-ton heat pump');
    expect(outbox[0]!.text).toMatch(/Labor \(hours\) × 6\s+\$660\.00/);
    expect(outbox[0]!.text).toMatch(/Total\s+\$4,860\.00/);
    expect(outbox[0]!.text).toContain('good until 2027-01-15');
    expect(outbox[0]!.text).toContain('/portal');
  });

  it('says so when there’s nobody to email', async () => {
    const office = await loginAs(app, 'associate');
    const { quote } = (
      await office.post('/api/quotes').send({
        customerId: leadId,
        serviceType: 'plumbing',
        title: 'Water heater',
        lines: [{ description: 'Water heater', quantity: 1, unitPrice: 1450 }],
      })
    ).body;
    const res = await office.post(`/api/quotes/${quote.id}/email`);
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('Lee Lead has no email address on file');
    expect(outbox).toEqual([]);
  });
});
