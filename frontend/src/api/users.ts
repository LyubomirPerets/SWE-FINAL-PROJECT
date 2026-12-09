import { requestJson } from './client';
import type { AssignableRole, TeamMember } from '../types/auth';

export function listUsers(signal?: AbortSignal) {
  return requestJson<{ users: TeamMember[] }>('/api/users', { signal, cache: 'no-store' });
}

export function setUserRole(id: number, role: AssignableRole) {
  return requestJson<{ user: TeamMember }>(`/api/users/${id}/role`, {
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
  return requestJson<{ user: TeamMember; invited: boolean }>('/api/users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Removes someone from the team; `unassigned` is how many upcoming visits were freed up. */
export function deactivateUser(id: number) {
  return requestJson<{ user: TeamMember; unassigned: number }>(`/api/users/${id}/deactivate`, {
    method: 'POST',
  });
}

export function reactivateUser(id: number) {
  return requestJson<{ user: TeamMember }>(`/api/users/${id}/reactivate`, { method: 'POST' });
}

/** Only for removed members with no work in the CRM. */
export function deleteUser(id: number) {
  return requestJson<void>(`/api/users/${id}`, { method: 'DELETE' });
}
