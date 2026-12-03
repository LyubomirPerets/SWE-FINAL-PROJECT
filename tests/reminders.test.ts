import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { closePool, pool } from '../src/db/pool.js';
import { outbox } from '../src/lib/mailer.js';
import { smsOutbox, toE164 } from '../src/lib/sms.js';
import { loginAs } from './helpers.js';

const app = createApp();
const CRON = 'Bearer test-cron-secret';
let accountId: number;

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

async function job(hours: number, status = 'scheduled') {
  const { rows } = await pool.query(
    `INSERT INTO jobs (account_id, service_type, scheduled_at, status)
     VALUES ($1, 'hvac', $2, $3) RETURNING id`,
    [accountId, hoursFromNow(hours), status],
  );
  return Number(rows[0].id);
}

const run = () => request(app).post('/api/reminders/run').set('Authorization', CRON);

beforeEach(async () => {
  await pool.query('TRUNCATE users, accounts, "session" RESTART IDENTITY CASCADE');
  const { rows } = await pool.query(`INSERT INTO accounts (name) VALUES ('Jane Doe') RETURNING id`);
  accountId = Number(rows[0].id);
  await pool.query(
    `INSERT INTO contacts (account_id, first_name, last_name, email_address, phone)
     VALUES ($1, 'Jane', 'Doe', 'jane@example.com', '(704) 555-0101'),
            ($1, 'Sam', 'Doe', NULL, '12')`,
    [accountId],
  );
  outbox.length = 0;
  smsOutbox.length = 0;
  config.CRON_SECRET = 'test-cron-secret';
});

afterEach(() => {
  config.CRON_SECRET = undefined;
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await closePool();
});

describe('visit reminders', () => {
  it('reminds scheduled visits about a day away, once, by email and text', async () => {
    const tomorrow = await job(24);
    await job(3); // too soon: it was tomorrow's job yesterday
    await job(60); // the day after: tomorrow's run gets it
    await job(24, 'cancelled');

    const res = await run();
    expect(res.status).toBe(200);
    expect(res.body.reminded).toBe(1);
    expect(res.body.results[0]).toMatchObject({ jobId: tomorrow, emails: 1, texts: 1 });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: 'jane@example.com' });
    expect(outbox[0]!.subject).toMatch(/^Reminder: your HVAC visit on /);
    // The unusable number '12' is skipped.
    expect(smsOutbox).toEqual([{ to: '+17045550101', body: expect.stringContaining('HVAC') }]);

    expect((await run()).body.reminded).toBe(0);
    expect(outbox).toHaveLength(1);
  });

  it('can’t send the same reminder twice when two runs overlap', async () => {
    await job(24);
    const [a, b] = await Promise.all([run(), run()]);
    expect(a.body.reminded + b.body.reminded).toBe(1);
    expect(outbox).toHaveLength(1);
  });

  it('needs the cron secret', async () => {
    expect((await request(app).post('/api/reminders/run')).status).toBe(401);
    expect(
      (await request(app).post('/api/reminders/run').set('Authorization', 'Bearer nope')).status,
    ).toBe(401);
    config.CRON_SECRET = undefined;
    expect((await run()).status).toBe(401);
  });

  it('lets the office send a reminder now, and a reschedule gets a new one', async () => {
    const id = await job(24 * 5);
    const office = await loginAs(app, 'associate');
    const res = await office.post(`/api/reminders/jobs/${id}`);
    expect(res.body.result).toMatchObject({ emails: 1, texts: 1 });
    expect((await office.get(`/api/jobs/${id}`)).body.job.reminderSentAt).not.toBeNull();

    await office.patch(`/api/jobs/${id}`).send({ scheduledAt: hoursFromNow(24) });
    expect((await office.get(`/api/jobs/${id}`)).body.job.reminderSentAt).toBeNull();
    expect((await run()).body.reminded).toBe(1);

    const tech = await loginAs(app, 'technician');
    expect((await tech.post(`/api/reminders/jobs/${id}`)).status).toBe(403);
    expect((await office.post('/api/reminders/jobs/999')).status).toBe(404);
  });

  it('keeps going when Twilio refuses a number, and reports it', async () => {
    config.TWILIO_ACCOUNT_SID = 'AC123';
    config.TWILIO_AUTH_TOKEN = 'token';
    config.TWILIO_FROM = '+15005550006';
    const fetch = vi.fn(async () =>
      Response.json({ message: 'The number is unverified.' }, { status: 400 }),
    );
    vi.stubGlobal('fetch', fetch);
    try {
      await job(24);
      const res = await run();
      expect(res.body.results[0]).toMatchObject({
        emails: 1,
        texts: 0,
        failures: ['+17045550101'],
      });
      const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
      expect(String(init.body)).toContain('To=%2B17045550101');
    } finally {
      config.TWILIO_ACCOUNT_SID = undefined;
      config.TWILIO_AUTH_TOKEN = undefined;
      config.TWILIO_FROM = undefined;
    }
  });
});

describe('phone numbers', () => {
  it('turns US numbers into E.164 and skips what isn’t a number', () => {
    expect(toE164('(704) 555-0101')).toBe('+17045550101');
    expect(toE164('1-704-555-0101')).toBe('+17045550101');
    expect(toE164('+44 20 7946 0958')).toBe('+442079460958');
    expect(toE164('555-0101')).toBeNull();
    expect(toE164(null)).toBeNull();
  });
});
