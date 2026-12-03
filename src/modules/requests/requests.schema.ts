import { z } from 'zod';
import { idSchema, optionalText } from '../../lib/http.js';
import { tradeKeys } from '../../lib/trades.js';

export const requestStatuses = ['open', 'scheduled', 'declined', 'cancelled'] as const;

// POST /api/portal/requests. accountId is required when the customer has accounts.
export const createRequestSchema = z.object({
  accountId: idSchema('account id').optional(),
  serviceType: z.enum(tradeKeys),
  preferredDate: z.iso.date({ message: 'Invalid date (use YYYY-MM-DD)' }).optional(),
  details: z.string().trim().min(1, 'Tell us what you need').max(2000),
  // Only for customers without an account yet: how to reach them and where the job is.
  phone: optionalText(40),
  address: optionalText(300),
});

export const listRequestsQuerySchema = z.object({
  status: z.enum(requestStatuses).optional(),
});

// POST /api/service-requests/:id/schedule
export const scheduleRequestSchema = z.object({
  scheduledAt: z.iso.datetime({ offset: true, message: 'Invalid date/time (use ISO 8601)' }),
  assignedTo: idSchema('technician id').nullable().optional(),
  notes: optionalText(5000),
});

// POST /api/service-requests/:id/decline
export const declineRequestSchema = z.object({
  response: z.string().trim().min(1, 'Tell the customer why').max(1000),
});

export type CreateRequestInput = z.infer<typeof createRequestSchema>;
export type ScheduleRequestInput = z.infer<typeof scheduleRequestSchema>;
