import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool } from '../../db/pool.js';
import type { InviteUserInput, SignupInput } from './user.schema.js';

export const STAFF_ROLES = ['manager', 'associate', 'technician'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
// Customers sign themselves up; only a manager can make someone staff.
export type Role = StaffRole | 'customer';
// The roles a manager can hand out. Managers themselves come from `npm run user:create`.
export const ASSIGNABLE_ROLES = ['customer', 'associate', 'technician'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

export interface PublicUser {
  id: number;
  email: string;
  name: string;
  role: Role;
  /** The workspace they belong to. Customers who sign up belong to the demo business. */
  companyId: number;
  /** Whether they've proven they own their email (customers must, to see their accounts). */
  emailVerified: boolean;
  /** When they were removed from the team; null while they're active. */
  deactivatedAt: string | null;
  createdAt: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  company_id: string;
  password_hash: string;
  email_verified_at: Date | null;
  deactivated_at: Date | null;
  created_at: Date;
}

const BCRYPT_ROUNDS = 10;
// Used to keep login timing similar whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);

function toPublic(row: UserRow): PublicUser {
  return {
    id: Number(row.id),
    email: row.email,
    name: row.name,
    role: row.role,
    companyId: Number(row.company_id),
    emailVerified: row.email_verified_at !== null,
    deactivatedAt: row.deactivated_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export class EmailTakenError extends Error {
  constructor() {
    super('Email already registered');
  }
}

export async function createUser(input: SignupInput): Promise<PublicUser> {
  const hash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
  try {
    // Signup always creates a customer; a manager promotes staff from the Team page.
    const { rows } = await pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'customer') RETURNING *`,
      [input.email, hash, input.name],
    );
    return toPublic(rows[0]!);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new EmailTakenError();
    throw err;
  }
}

/**
 * A staff member added by a manager. Their password is random and never shown, so nobody
 * can sign in as them until they choose one from the invite email.
 */
export async function createStaffUser(input: InviteUserInput): Promise<PublicUser> {
  const hash = await bcrypt.hash(randomBytes(32).toString('base64url'), BCRYPT_ROUNDS);
  try {
    const { rows } = await pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [input.email, hash, input.name, input.role],
    );
    return toPublic(rows[0]!);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new EmailTakenError();
    throw err;
  }
}

export async function verifyCredentials(
  email: string,
  password: string,
): Promise<PublicUser | null> {
  const { rows } = await pool.query<UserRow>(
    'SELECT * FROM users WHERE lower(email) = lower($1) AND deactivated_at IS NULL',
    [email],
  );
  const row = rows[0];
  const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
  return row && ok ? toPublic(row) : null;
}

/** An active user. Removed team members aren't found, so they can't act or sign in. */
export async function findById(id: number): Promise<PublicUser | null> {
  const { rows } = await pool.query<UserRow>(
    'SELECT * FROM users WHERE id = $1 AND deactivated_at IS NULL',
    [id],
  );
  return rows[0] ? toPublic(rows[0]) : null;
}

export async function listUsers(): Promise<PublicUser[]> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users ORDER BY lower(name), id');
  return rows.map(toPublic);
}

export class RoleChangeError extends Error {}

/**
 * Sets a user's role and carries it into their open sessions, so a promotion or
 * demotion applies on their next request without signing them out.
 */
export async function setRole(
  actorId: number,
  userId: number,
  role: AssignableRole,
): Promise<PublicUser | null> {
  if (actorId === userId) throw new RoleChangeError('You can’t change your own role.');
  const { rows } = await pool.query<UserRow>(
    `UPDATE users SET role = $2, updated_at = now()
      WHERE id = $1 AND role <> 'manager' AND deactivated_at IS NULL RETURNING *`,
    [userId, role],
  );
  if (!rows[0]) {
    const existing = await findById(userId);
    if (existing) throw new RoleChangeError('Managers can’t be changed here.');
    return null;
  }
  await pool.query(
    `UPDATE "session"
        SET sess = jsonb_set(sess::jsonb, '{role}', to_jsonb($2::text))::json
      WHERE sess->>'userId' = $1::text`,
    [userId, role],
  );
  return toPublic(rows[0]);
}

/** Why a manager can't remove, restore or delete this person. */
export class TeamChangeError extends Error {}

/** The user, removed or not, or null. For the Team page's own checks. */
async function anyUser(id: number): Promise<UserRow | null> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0] ?? null;
}

/**
 * Removes someone from the team: they're signed out everywhere, their emailed links stop
 * working, and visits still ahead of them go back to unassigned for the office to hand
 * out. Everything they did keeps their name. Returns how many visits were unassigned.
 */
export async function deactivateUser(
  actorId: number,
  userId: number,
): Promise<{ user: PublicUser; unassigned: number } | null> {
  if (actorId === userId) throw new TeamChangeError('You can’t remove yourself.');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<UserRow>('SELECT * FROM users WHERE id = $1 FOR UPDATE', [
      userId,
    ]);
    const row = rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return null;
    }
    if (row.role === 'manager') throw new TeamChangeError('Managers can’t be removed here.');
    if (row.deactivated_at) throw new TeamChangeError(`${row.name} was already removed.`);
    const { rows: updated } = await client.query<UserRow>(
      `UPDATE users SET deactivated_at = now(), updated_at = now() WHERE id = $1 RETURNING *`,
      [userId],
    );
    await client.query(`DELETE FROM "session" WHERE sess->>'userId' = $1::text`, [userId]);
    await client.query('DELETE FROM auth_tokens WHERE user_id = $1', [userId]);
    const { rowCount } = await client.query(
      `UPDATE jobs SET assigned_to = NULL, updated_at = now()
        WHERE assigned_to = $1 AND status = 'scheduled' AND scheduled_at > now()`,
      [userId],
    );
    await client.query('COMMIT');
    return { user: toPublic(updated[0]!), unassigned: rowCount ?? 0 };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Brings a removed team member back. Their password still works; visits aren't reassigned. */
export async function reactivateUser(userId: number): Promise<PublicUser | null> {
  const { rows } = await pool.query<UserRow>(
    `UPDATE users SET deactivated_at = NULL, updated_at = now()
      WHERE id = $1 AND deactivated_at IS NOT NULL RETURNING *`,
    [userId],
  );
  if (rows[0]) return toPublic(rows[0]);
  const existing = await anyUser(userId);
  if (existing) throw new TeamChangeError(`${existing.name} is already on the team.`);
  return null;
}

/** Whether anything in the CRM points at this user (so deleting them would blank it). */
export async function hasRecords(userId: number): Promise<boolean> {
  const { rows } = await pool.query<{ used: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM jobs WHERE assigned_to = $1 OR created_by = $1)
         OR EXISTS (SELECT 1 FROM customers WHERE created_by = $1)
         OR EXISTS (SELECT 1 FROM invoices WHERE created_by = $1)
         OR EXISTS (SELECT 1 FROM quotes WHERE created_by = $1)
         OR EXISTS (SELECT 1 FROM service_requests WHERE requested_by = $1)
         OR EXISTS (SELECT 1 FROM audit_log WHERE user_id = $1) AS used`,
    [userId],
  );
  return rows[0]!.used;
}

/**
 * Deletes a removed team member for good: only one with no work in the CRM, such as
 * someone added by mistake. Anyone else stays removed, so their records keep a name.
 */
export async function deleteUser(userId: number): Promise<boolean> {
  const row = await anyUser(userId);
  if (!row) return false;
  if (!row.deactivated_at) throw new TeamChangeError('Remove them from the team first.');
  if (await hasRecords(userId))
    throw new TeamChangeError(
      `${row.name} has work in the CRM, so they stay listed as removed to keep their name on it.`,
    );
  await pool.query('DELETE FROM users WHERE id = $1', [userId]);
  return true;
}

export async function findByEmail(email: string): Promise<PublicUser | null> {
  const { rows } = await pool.query<UserRow>(
    'SELECT * FROM users WHERE lower(email) = lower($1) AND deactivated_at IS NULL',
    [email],
  );
  return rows[0] ? toPublic(rows[0]) : null;
}

export async function markEmailVerified(userId: number): Promise<PublicUser | null> {
  const { rows } = await pool.query<UserRow>(
    `UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now()
      WHERE id = $1 RETURNING *`,
    [userId],
  );
  return rows[0] ? toPublic(rows[0]) : null;
}

/**
 * Sets a new password and signs the user out everywhere, so whoever knew the old one
 * (or stole a session) loses access. Resetting by email also proves the address.
 */
export async function resetPassword(userId: number, password: string): Promise<void> {
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  await pool.query(
    `UPDATE users SET password_hash = $2, email_verified_at = COALESCE(email_verified_at, now()),
            updated_at = now()
      WHERE id = $1`,
    [userId, hash],
  );
  await pool.query(`DELETE FROM "session" WHERE sess->>'userId' = $1::text`, [userId]);
}
