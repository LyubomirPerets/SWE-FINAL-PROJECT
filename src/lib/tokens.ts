// One-time links for email verification and password reset. The link carries a random
// token; only its SHA-256 hash is stored, so a leaked database can't be used to reset
// anyone's password.

import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../db/pool.js';

export type TokenPurpose = 'verify_email' | 'reset_password';

const LIFETIME: Record<TokenPurpose, string> = {
  verify_email: '24 hours',
  reset_password: '30 minutes',
};

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Creates a token for the user, replacing any unused one for the same purpose. `lifetime`
 * (a Postgres interval) overrides the default, e.g. for a new team member's invite.
 */
export async function issueToken(
  userId: number,
  purpose: TokenPurpose,
  lifetime: string = LIFETIME[purpose],
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await pool.query(`DELETE FROM auth_tokens WHERE user_id = $1 AND purpose = $2`, [
    userId,
    purpose,
  ]);
  await pool.query(
    `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + $4::interval)`,
    [userId, purpose, hashToken(token), lifetime],
  );
  return token;
}

/** Uses up a token. Returns its user id, or null if it's unknown, expired or already used. */
export async function consumeToken(token: string, purpose: TokenPurpose): Promise<number | null> {
  const { rows } = await pool.query<{ user_id: string }>(
    `DELETE FROM auth_tokens
      WHERE token_hash = $1 AND purpose = $2 AND expires_at > now()
      RETURNING user_id`,
    [hashToken(token), purpose],
  );
  return rows[0] ? Number(rows[0].user_id) : null;
}

export const tokenLifetime = (purpose: TokenPurpose) => LIFETIME[purpose];
