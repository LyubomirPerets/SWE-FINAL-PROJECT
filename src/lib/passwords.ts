// Rules for new passwords, following NIST SP 800-63B: a minimum length and a check
// against known-breached passwords, but no "one symbol, one capital" rules, which push
// people towards predictable passwords like Password1!.

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';

export const MIN_PASSWORD_LENGTH = 12;

export const newPasswordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters`)
  .max(128, 'Password must be at most 128 characters');

export const BREACHED_MESSAGE =
  'This password has appeared in a data breach. Choose a different one.';

/**
 * Whether the password is in Have I Been Pwned's list of breached passwords.
 * Only the first 5 characters of its SHA-1 hash leave the server (k-anonymity), so the
 * service never learns the password. If the service can't be reached, the password is
 * allowed: an outage there shouldn't stop people signing up.
 */
export async function isBreachedPassword(password: string): Promise<boolean> {
  if (!config.PASSWORD_BREACH_CHECK) return false;
  const hash = createHash('sha1').update(password).digest('hex').toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const body = await res.text();
    return body.split('\n').some((line) => {
      const [s, count] = line.trim().split(':');
      return s === suffix && Number(count) > 0;
    });
  } catch {
    return false;
  }
}
