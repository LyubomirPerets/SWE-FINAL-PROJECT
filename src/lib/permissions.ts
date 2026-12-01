import type { Role } from '../modules/users/user.service.js';

/**
 * Which roles may perform each action. Keep this the single source of truth for
 * persona-based access, and mirror it in frontend/src/lib/permissions.ts.
 */
export const PERMISSIONS = {
  // The service catalog (names and prices) is set by management only.
  'services:write': ['manager'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | undefined, permission: Permission): boolean {
  return !!role && (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
