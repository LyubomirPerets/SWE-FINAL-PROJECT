import { requestJson } from './client';
import type { AssignableRole, User } from '../types/auth';

export function listUsers(signal?: AbortSignal) {
  return requestJson<{ users: User[] }>('/api/users', { signal, cache: 'no-store' });
}

export function setUserRole(id: number, role: AssignableRole) {
  return requestJson<{ user: User }>(`/api/users/${id}/role`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export interface InviteInput {
  name: string;
  email: string;
  role: 'associate' | 'technician';
}

/** Adds a staff member; `invited` says whether the set-your-password email went out. */
export function inviteUser(input: InviteInput) {
  return requestJson<{ user: User; invited: boolean }>('/api/users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
