import type { User } from '../types/auth';

type Role = User['role'];

/**
 * Mirrors src/lib/permissions.ts on the backend. The backend enforces these;
 * the frontend only uses them to hide actions the user can't take.
 */
export const PERMISSIONS = {
  'services:write': ['manager'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(user: Pick<User, 'role'> | null | undefined, permission: Permission): boolean {
  return !!user && (PERMISSIONS[permission] as readonly Role[]).includes(user.role);
}
