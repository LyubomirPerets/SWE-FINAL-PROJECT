import bcrypt from 'bcryptjs';
import { pool } from '../../db/pool.js';
import type { SignupInput } from './user.schema.js';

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
  createdAt: string;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  password_hash: string;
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

export async function verifyCredentials(
  email: string,
  password: string,
): Promise<PublicUser | null> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE lower(email) = lower($1)', [
    email,
  ]);
  const row = rows[0];
  const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
  return row && ok ? toPublic(row) : null;
}

export async function findById(id: number): Promise<PublicUser | null> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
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
      WHERE id = $1 AND role <> 'manager' RETURNING *`,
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
