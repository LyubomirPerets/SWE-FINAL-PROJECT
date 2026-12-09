import { z } from 'zod';
import { idSchema, optionalText } from '../../lib/http.js';

// Address fields shared by accounts and contacts.
export const addressFields = {
  address1: optionalText(200),
  address2: optionalText(200),
  city: optionalText(100),
  state: optionalText(50),
  zipcode: optionalText(20),
};

export const accountStatuses = ['new', 'renewed', 'expired'] as const;

const optionalDate = z.preprocess(
  (v) => (v === '' ? null : v),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
    .nullable()
    .optional(),
);

export const TERM_ORDER_MESSAGE = 'End date must be on or after the start date';

const fields = {
  isBusiness: z.boolean(),
  name: z.string().trim().min(1, 'Name is required').max(200),
  ...addressFields,
  status: z.enum(accountStatuses),
  startDate: optionalDate,
  endDate: optionalDate,
};

// Compares YYYY-MM-DD strings, which sort like dates.
const termInOrder = (a: { startDate?: string | null; endDate?: string | null }) =>
  !a.startDate || !a.endDate || a.endDate >= a.startDate;

export const createAccountSchema = z
  .object({
    ...fields,
    isBusiness: fields.isBusiness.default(false),
    status: fields.status.default('new'),
  })
  .refine(termInOrder, { message: TERM_ORDER_MESSAGE, path: ['endDate'] });
// When only one date is sent, the database checks it against the stored one.
export const updateAccountSchema = z
  .object(fields)
  .partial()
  .refine(termInOrder, { message: TERM_ORDER_MESSAGE, path: ['endDate'] });

/** Replaces the full list of services an account subscribes to. */
export const setAccountServicesSchema = z.object({
  serviceIds: z.array(idSchema('service id')).max(100),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
