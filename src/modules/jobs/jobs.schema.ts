import { z } from 'zod';
import { tradeKeys } from '../../lib/trades.js';

export const serviceTypes = tradeKeys;
export const jobStatuses = ['scheduled', 'in_progress', 'completed', 'cancelled'] as const;

const id = (label: string) =>
  z.coerce.number().int(`Invalid ${label}`).positive(`Invalid ${label}`);

// A job is one scheduled visit to a customer's home (the ERD calls this "Services").
// No defaults here: zod 4 still applies defaults inside .partial(), so a PATCH would reset them.
const jobFields = z.object({
  customerId: id('customer id'),
  serviceType: z.enum(serviceTypes),
  scheduledAt: z.string().datetime({ offset: true, message: 'Invalid date/time (use ISO 8601)' }),
  // The technician doing the work. Can be left empty and assigned later.
  assignedTo: id('technician id').optional(),
  status: z.enum(jobStatuses),
  notes: z.string().trim().max(5000).optional(),
});

export const createJobSchema = jobFields.extend({
  status: jobFields.shape.status.default('scheduled'),
});

export const updateJobSchema = jobFields.partial();

// Technicians can only update progress and notes on their own jobs, not reassign or reschedule.
export const technicianUpdateJobSchema = jobFields
  .pick({ status: true, notes: true })
  .partial()
  .strict();

export const jobParamsSchema = z.object({
  id: id('job id'),
});

export type CreateJobInput = z.infer<typeof createJobSchema>;
export type UpdateJobInput = z.infer<typeof updateJobSchema>;
export type TechnicianUpdateJobInput = z.infer<typeof technicianUpdateJobSchema>;
