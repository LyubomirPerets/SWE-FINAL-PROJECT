import { z } from 'zod';
import { optionalText } from '../../lib/http.js';

// The catalog of services an account can subscribe to (the `services` table).
const fields = {
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: optionalText(1000),
  price: z.coerce
    .number({ invalid_type_error: 'Enter a price like 29.99' })
    .min(0, 'Price can’t be negative')
    .max(99_999_999.99)
    .multipleOf(0.01, 'Use at most 2 decimal places'),
};

export const createServiceSchema = z.object(fields);
export const updateServiceSchema = z.object(fields).partial();

export type CreateServiceInput = z.infer<typeof createServiceSchema>;
export type UpdateServiceInput = z.infer<typeof updateServiceSchema>;
