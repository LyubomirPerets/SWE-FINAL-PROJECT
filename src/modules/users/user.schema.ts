import { z } from 'zod';
import { newPasswordSchema } from '../../lib/passwords.js';

export const signupSchema = z.object({
  email: z.string().trim().email().max(254),
  password: newPasswordSchema,
  name: z.string().trim().min(1).max(100),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const tokenSchema = z.object({ token: z.string().min(1).max(200) });

export const forgotPasswordSchema = z.object({ email: z.string().trim().email().max(254) });

export const resetPasswordSchema = z.object({
  token: z.string().min(1).max(200),
  password: newPasswordSchema,
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export const setRoleSchema = z.object({
  role: z.enum(['customer', 'associate', 'technician'], {
    error: 'Role must be customer, associate or technician',
  }),
});

// POST /api/users: a manager adds a staff member, who sets a password from the invite email.
export const inviteUserSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email: z.string().trim().email('Enter a valid email address').max(254),
  role: z.enum(['associate', 'technician'], { error: 'Role must be associate or technician' }),
});

export type InviteUserInput = z.infer<typeof inviteUserSchema>;
