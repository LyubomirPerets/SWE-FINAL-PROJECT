// The emails the auth flow sends. Plain text: it renders everywhere and can't hide a link.
import { config } from '../../config.js';
import { sendMail } from '../../lib/mailer.js';
import { issueToken, tokenLifetime } from '../../lib/tokens.js';
import type { PublicUser } from './user.service.js';

export async function sendVerificationEmail(user: PublicUser): Promise<void> {
  const token = await issueToken(user.id, 'verify_email');
  await sendMail({
    to: user.email,
    subject: 'Confirm your email for Lyra',
    text: `Hi ${user.name},

Confirm your email address to finish setting up your Lyra account:

${config.APP_URL}/verify-email?token=${token}

The link works for ${tokenLifetime('verify_email')}. If you didn't sign up, ignore this email.`,
  });
}

export async function sendPasswordResetEmail(user: PublicUser): Promise<void> {
  const token = await issueToken(user.id, 'reset_password');
  await sendMail({
    to: user.email,
    subject: 'Reset your Lyra password',
    text: `Hi ${user.name},

Someone asked to reset the password for your Lyra account. To choose a new one, open:

${config.APP_URL}/reset-password?token=${token}

The link works for ${tokenLifetime('reset_password')} and only once. If you didn't ask for this, ignore this email: your password stays the same.`,
  });
}

export const INVITE_LIFETIME = '7 days';

/** A manager added this person to the team: they choose their own password from the link. */
export async function sendInviteEmail(user: PublicUser, invitedBy: string): Promise<void> {
  const token = await issueToken(user.id, 'reset_password', INVITE_LIFETIME);
  await sendMail({
    to: user.email,
    subject: `${invitedBy} added you to Lyra`,
    text: `Hi ${user.name},

${invitedBy} added you to your team's Lyra workspace as ${user.role === 'associate' ? 'an' : 'a'} ${user.role}. To choose your password and sign in, open:

${config.APP_URL}/reset-password?token=${token}

The link works for ${INVITE_LIFETIME} and only once. After it expires, use "Forgot password" on the sign-in page with this email address.`,
  });
}
