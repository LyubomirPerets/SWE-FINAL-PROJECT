// POST /api/messages/text: the office texts an account contact or a lead, through Twilio
// (src/lib/sms.ts). Texts to contacts are saved in the account's interaction log.
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { idSchema, wrap } from '../../lib/http.js';
import { sendSms, smsConfigured, toE164 } from '../../lib/sms.js';
import { requireRole } from '../../middleware/auth.js';
import { getContact } from '../contacts/contacts.service.js';
import { getCustomer } from '../customers/customers.service.js';
import { createInteraction } from '../interactions/interactions.service.js';

const textSchema = z
  .object({
    contactId: idSchema('contact id').optional(),
    customerId: idSchema('lead id').optional(),
    body: z.string().trim().min(1, 'Write a message').max(600, 'At most 600 characters'),
  })
  .refine((v) => (v.contactId === undefined) !== (v.customerId === undefined), {
    message: 'Choose a contact or a lead',
    path: ['contactId'],
  });

export const messagesRouter = Router();
messagesRouter.use(requireRole('associate', 'manager'));

messagesRouter.post(
  '/text',
  wrap(async (req, res) => {
    const { contactId, customerId, body } = textSchema.parse(req.body);
    const person = contactId
      ? await getContact(contactId).then(
          (c) => c && { name: `${c.firstName} ${c.lastName}`, phone: c.phone },
        )
      : await getCustomer(customerId!).then(
          (c) => c && { name: `${c.firstName} ${c.lastName}`, phone: c.phone },
        );
    if (!person) return void res.status(404).json({ error: 'Not found' });
    const to = toE164(person.phone);
    if (!to)
      return void res
        .status(400)
        .json({ error: `${person.name} has no phone number we can text.` });

    const sender = await pool.query<{ name: string }>('SELECT name FROM users WHERE id = $1', [
      req.session.userId,
    ]);
    try {
      await sendSms({ to, body });
    } catch (err) {
      console.error('Text failed:', err);
      const reason = err instanceof Error ? err.message.replace(/^Twilio \d+: /, '') : '';
      return void res.status(502).json({ error: `The text didn’t send. ${reason}`.trim() });
    }
    const interaction = contactId
      ? await createInteraction({
          contactId,
          type: 'text',
          notes: `${sender.rows[0]?.name ?? 'The office'} texted: ${body}`,
        })
      : null;
    res.json({ sentTo: to, delivered: smsConfigured(), interaction });
  }),
);
