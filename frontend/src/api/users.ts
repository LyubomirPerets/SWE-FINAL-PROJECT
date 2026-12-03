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
