// Visit reminders, by email and text, to the contacts of the job's account.
import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { sendMail } from '../../lib/mailer.js';
import { sendSms, toE164 } from '../../lib/sms.js';
import { tradeName, type TradeKey } from '../../lib/trades.js';

interface ReminderJob {
  id: number;
  serviceType: TradeKey;
  scheduledAt: Date;
  accountName: string;
  technicianName: string | null;
}

export interface ReminderResult {
  jobId: number;
  emails: number;
  texts: number;
  /** Recipients we couldn't reach, e.g. numbers a Twilio trial hasn't verified. */
  failures: string[];
}

function when(date: Date): string {
  return date.toLocaleString('en-US', {
    timeZone: config.BUSINESS_TIME_ZONE,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

async function remind(job: ReminderJob): Promise<ReminderResult> {
  const { rows: contacts } = await pool.query<{
    first_name: string;
    email_address: string | null;
    phone: string | null;
  }>(
    `SELECT c.first_name, c.email_address, c.phone FROM contacts c
       JOIN jobs j ON j.account_id = c.account_id
      WHERE j.id = $1`,
    [job.id],
  );
  const trade = tradeName(job.serviceType);
  const tech = job.technicianName ? ` ${job.technicianName} will be there.` : '';
  const result: ReminderResult = { jobId: job.id, emails: 0, texts: 0, failures: [] };

  for (const c of contacts) {
    if (c.email_address) {
      try {
        await sendMail({
          to: c.email_address,
          subject: `Reminder: your ${trade} visit on ${when(job.scheduledAt)}`,
          text: `Hi ${c.first_name},

This is a reminder of your ${trade} visit for ${job.accountName} on ${when(job.scheduledAt)}.${tech}

You can see your visits at ${config.APP_URL}/portal. Need to reschedule? Reply to this email or call the office.`,
        });
        result.emails += 1;
      } catch (err) {
        console.error(`Reminder email to ${c.email_address} failed:`, err);
        result.failures.push(c.email_address);
      }
    }
    const phone = toE164(c.phone);
    if (phone) {
      try {
        await sendSms({
          to: phone,
          body: `Lyra: reminder of your ${trade} visit ${when(job.scheduledAt)}.${tech} Reply STOP to opt out.`,
        });
        result.texts += 1;
      } catch (err) {
        console.error(`Reminder text to ${phone} failed:`, err);
        result.failures.push(phone);
      }
    }
  }
  return result;
}

const CLAIM = `
  UPDATE jobs j SET reminder_sent_at = now()
    FROM accounts a
   WHERE a.id = j.account_id AND %WHERE%
  RETURNING j.id, j.service_type, j.scheduled_at, a.name AS account_name,
    (SELECT name FROM users WHERE id = j.assigned_to) AS technician_name`;

type ClaimRow = {
  id: string;
  service_type: TradeKey;
  scheduled_at: Date;
  account_name: string;
  technician_name: string | null;
};

const toJob = (r: ClaimRow): ReminderJob => ({
  id: Number(r.id),
  serviceType: r.service_type,
  scheduledAt: r.scheduled_at,
  accountName: r.account_name,
  technicianName: r.technician_name,
});

/**
 * Reminds every scheduled visit 12 to 36 hours away that hasn't had a reminder: run once a
 * day, that's each visit the day before. Jobs are claimed before sending, so two runs at
 * once can't remind the same visit twice.
 */
export async function sendDueReminders(): Promise<ReminderResult[]> {
  const { rows } = await pool.query<ClaimRow>(
    CLAIM.replace(
      '%WHERE%',
      `j.status = 'scheduled' AND j.reminder_sent_at IS NULL
       AND j.scheduled_at BETWEEN now() + interval '12 hours' AND now() + interval '36 hours'`,
    ),
  );
  const results: ReminderResult[] = [];
  for (const row of rows) results.push(await remind(toJob(row)));
  return results;
}

/** Sends one job's reminder now, whenever it is (the office's button). Null if no such job. */
export async function sendReminderNow(jobId: number): Promise<ReminderResult | null> {
  const { rows } = await pool.query<ClaimRow>(CLAIM.replace('%WHERE%', 'j.id = $1'), [jobId]);
  return rows[0] ? remind(toJob(rows[0])) : null;
}
