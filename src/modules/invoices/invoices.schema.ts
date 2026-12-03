import { z } from 'zod';
import { idSchema } from '../../lib/http.js';

// POST /api/invoices { jobId, amount: dollars, description }
export const createInvoiceSchema = z.object({
  jobId: idSchema('job id'),
  amount: z.coerce
    .number({ message: 'Enter an amount' })
    .min(0.5, 'Stripe’s minimum is $0.50')
    .max(100_000, 'That’s more than one invoice can be'),
  description: z.string().trim().min(1, 'Describe the work').max(200),
});

export const confirmPaymentSchema = z.object({ sessionId: z.string().min(1).max(200) });
