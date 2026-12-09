import { requestJson } from './client';
import type { Account, AccountInput } from '../types/crm';

export function listAccounts(signal?: AbortSignal) {
  return requestJson<{ accounts: Account[] }>('/api/accounts', { signal, cache: 'no-store' });
}

export function getAccount(id: number, signal?: AbortSignal) {
  return requestJson<{ account: Account }>(`/api/accounts/${id}`, { signal, cache: 'no-store' });
}

export function createAccount(input: AccountInput) {
  return requestJson<{ account: Account }>('/api/accounts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateAccount(id: number, input: AccountInput) {
  return requestJson<{ account: Account }>(`/api/accounts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteAccount(id: number) {
  return requestJson<void>(`/api/accounts/${id}`, { method: 'DELETE' });
}

/** Replaces the account's services with exactly these. */
export function setAccountServices(id: number, serviceIds: number[]) {
  return requestJson<{ account: Account }>(`/api/accounts/${id}/services`, {
    method: 'PUT',
    body: JSON.stringify({ serviceIds }),
  });
}

/** Extends the term by a year and marks the account renewed. */
export function renewAccount(id: number) {
  return requestJson<{ account: Account }>(`/api/accounts/${id}/renew`, { method: 'POST' });
}
