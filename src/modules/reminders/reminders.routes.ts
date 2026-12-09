import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { config } from '../../config.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { requireRole } from '../../middleware/auth.js';
import { extendAllSeries } from '../jobs/series.service.js';
import { sendDueReminders, sendReminderNow } from './reminders.service.js';

export const remindersRouter = Router();

function hasCronSecret(header: string | undefined): boolean {
  if (!config.CRON_SECRET || !header) return false;
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${config.CRON_SECRET}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// POST /api/reminders/run, called once a day by .github/workflows/reminders.yml with
// "Authorization: Bearer <CRON_SECRET>".
remindersRouter.post(
  '/run',
  wrap(async (req, res) => {
    if (!hasCronSecret(req.get('authorization'))) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    // Book the next repeating visits first, so any due tomorrow get their reminder too.
    const booked = await extendAllSeries();
    const results = await sendDueReminders();
    res.json({ booked, reminded: results.length, results });
  }),
);

// POST /api/reminders/jobs/:id: the office sends one job's reminder now.
remindersRouter.post(
  '/jobs/:id',
  requireRole('associate', 'manager'),
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const result = await sendReminderNow(id);
    if (!result) return void res.status(404).json({ error: 'Job not found' });
    res.json({ result });
  }),
);
