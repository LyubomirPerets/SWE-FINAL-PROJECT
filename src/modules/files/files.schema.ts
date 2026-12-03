import { z } from 'zod';
import { idSchema, optionalText } from '../../lib/http.js';

// File records on an account (the `files` table). Only metadata: the file itself lives at `url`.
// Uploading to S3 is the attachments module's job; this just records a link.
const fields = {
  fileName: z.string().trim().min(1, 'File name is required').max(255),
  description: optionalText(1000),
  url: z
    .string()
    .trim()
    .max(2000)
    .url('Enter a full link starting with https://')
    .refine((u) => /^https?:\/\//i.test(u), 'Enter a full link starting with https://'),
};

export const createFileSchema = z.object({ accountId: idSchema('account id'), ...fields });
export const updateFileSchema = z.object(fields).partial();
export const listFilesQuerySchema = z.object({ accountId: idSchema('account id') });

export type CreateFileInput = z.infer<typeof createFileSchema>;
export type UpdateFileInput = z.infer<typeof updateFileSchema>;
