import { z } from 'zod';
import { idSchema, optionalText } from '../../lib/http.js';
import { addressFields } from '../accounts/accounts.schema.js';

// People at an account (the `contacts` table). The account can't be changed after creation.
const fields = {
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  lastName: z.string().trim().min(1, 'Last name is required').max(100),
  phone: optionalText(50),
  emailAddress: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().email('Enter an email like name@example.com').max(255).nullable().optional(),
  ),
  ...addressFields,
};

export const createContactSchema = z.object({ accountId: idSchema('account id'), ...fields });
export const updateContactSchema = z.object(fields).partial();
export const listContactsQuerySchema = z.object({ accountId: idSchema('account id').optional() });

export type CreateContactInput = z.infer<typeof createContactSchema>;
export type UpdateContactInput = z.infer<typeof updateContactSchema>;
