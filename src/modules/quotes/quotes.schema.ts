import { z } from 'zod';
import { idSchema, optionalText } from '../../lib/http.js';
import { tradeKeys } from '../../lib/trades.js';

export const quoteStatuses = ['draft', 'sent', 'accepted', 'declined'] as const;

const lineSchema = z.object({
  description: z.string().trim().min(1, 'Describe the work').max(300),
  quantity: z.coerce
    .number({ message: 'Enter a quantity' })
    .positive('Quantity must be more than 0')
    .max(100_000)
    .multipleOf(0.01, 'Use at most 2 decimals'),
  // Dollars, as typed: "1250" or "1,250.50".
  unitPrice: z.preprocess(
    (v) => (typeof v === 'string' ? v.replace(/[$,\s]/g, '') : v),
    z.coerce
      .number({ message: 'Enter a price' })
      .min(0, 'Price can’t be negative')
      .max(1_000_000, 'That’s more than $1,000,000'),
  ),
});

const fields = {
  serviceType: z.enum(tradeKeys),
  title: z.string().trim().min(1, 'Give the quote a title').max(200),
  notes: optionalText(5000),
  validUntil: z.preprocess(
    (v) => (v === '' ? null : v),
    z.iso.date({ message: 'Use the format YYYY-MM-DD' }).nullable().optional(),
  ),
  lines: z.array(lineSchema).min(1, 'Add at least one line').max(50, 'At most 50 lines'),
};

// POST /api/quotes: for a lead (customerId) or an account (accountId), not both.
export const createQuoteSchema = z
  .object({
    customerId: idSchema('lead id').optional(),
    accountId: idSchema('account id').optional(),
    ...fields,
  })
  .refine((q) => (q.customerId === undefined) !== (q.accountId === undefined), {
    message: 'Choose a lead or an account',
    path: ['accountId'],
  });

// PATCH /api/quotes/:id (drafts and sent quotes only).
export const updateQuoteSchema = z.object(fields).partial();

export const listQuotesQuerySchema = z.object({
  status: z.enum(quoteStatuses).optional(),
  customerId: idSchema('lead id').optional(),
  accountId: idSchema('account id').optional(),
});

// POST /api/quotes/:id/accept. With scheduledAt, an account's quote books the visit too.
export const acceptQuoteSchema = z.object({
  scheduledAt: z.iso
    .datetime({ offset: true, message: 'Invalid date/time (use ISO 8601)' })
    .optional(),
  assignedTo: idSchema('technician id').nullable().optional(),
});

export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;
export type UpdateQuoteInput = z.infer<typeof updateQuoteSchema>;
export type ListQuotesQuery = z.infer<typeof listQuotesQuerySchema>;
export type QuoteLineInput = z.infer<typeof lineSchema>;
