import { z } from 'zod';
import { idSchema, optionalText } from '../../lib/http.js';
import { tradeKeys } from '../../lib/trades.js';

export const serviceTypes = tradeKeys;
export const jobStatuses = ['scheduled', 'in_progress', 'completed', 'cancelled'] as const;

// A job is one scheduled visit to an account (the ERD calls this "Services").
// No defaults here: zod 4 still applies defaults inside .partial(), so a PATCH would reset them.
const jobFields = z.object({
  accountId: idSchema('account id'),
  serviceType: z.enum(serviceTypes),
  scheduledAt: z.iso.datetime({ offset: true, message: 'Invalid date/time (use ISO 8601)' }),
  // The technician doing the work. null (or left out) means not assigned yet.
  assignedTo: idSchema('technician id').nullable(),
  status: z.enum(jobStatuses),
  notes: optionalText(5000),
});

const endsOn = z.preprocess(
  (v) => (v === '' ? null : v),
  z.iso.date({ message: 'Use the format YYYY-MM-DD' }).nullable(),
);

export const createJobSchema = jobFields.extend({
  status: jobFields.shape.status.default('scheduled'),
  assignedTo: jobFields.shape.assignedTo.optional(),
  // Makes this the first visit of a repeating series.
  repeat: z
    .object({
      frequency: z.enum(['weekly', 'biweekly', 'monthly', 'yearly']),
      endsOn: endsOn.optional(),
    })
    .optional(),
});

// PATCH /api/jobs/series/:id: applies to every upcoming visit in the series.
export const updateSeriesSchema = z
  .object({
    assignedTo: idSchema('technician id').nullable(),
    notes: optionalText(5000),
    endsOn,
  })
  .partial()
  .strict();

export const updateJobSchema = jobFields.partial().strict();

// Technicians can only update progress and notes on their own jobs, not reassign or reschedule.
export const technicianUpdateJobSchema = jobFields
  .pick({ status: true, notes: true })
  .partial()
  .strict();

// GET /api/jobs?status=&accountId=&assignedTo=&from=&to=
export const listJobsQuerySchema = z.object({
  status: z.enum(jobStatuses).optional(),
  accountId: idSchema('account id').optional(),
  assignedTo: idSchema('technician id').optional(),
  from: z.iso.datetime({ offset: true, message: 'Invalid date/time (use ISO 8601)' }).optional(),
  to: z.iso.datetime({ offset: true, message: 'Invalid date/time (use ISO 8601)' }).optional(),
});

export const jobParamsSchema = z.object({ id: idSchema('job id') });

export type CreateJobInput = z.infer<typeof createJobSchema>;
export type UpdateJobInput = z.infer<typeof updateJobSchema>;
export type TechnicianUpdateJobInput = z.infer<typeof technicianUpdateJobSchema>;
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;
