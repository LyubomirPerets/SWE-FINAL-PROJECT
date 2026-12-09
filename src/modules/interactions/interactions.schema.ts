import { z } from 'zod';
import { idSchema, optionalText } from '../../lib/http.js';

// Matches the CHECK constraint on interaction_log.type (006_interactions.sql).
export const interactionTypes = ['call', 'email', 'text', 'meeting', 'visit', 'note'] as const;

export const createInteractionSchema = z.object({
  contactId: idSchema('contact id'),
  type: z.enum(interactionTypes),
  notes: optionalText(5000),
});

// One of accountId or contactId is required, so the log is always scoped.
export const listInteractionsQuerySchema = z
  .object({
    accountId: idSchema('account id').optional(),
    contactId: idSchema('contact id').optional(),
  })
  .refine((q) => (q.accountId === undefined) !== (q.contactId === undefined), {
    message: 'Pass exactly one of accountId or contactId',
    path: ['accountId'],
  });

export type CreateInteractionInput = z.infer<typeof createInteractionSchema>;
