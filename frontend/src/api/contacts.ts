import { requestJson } from './client';
import type { Contact, ContactInput } from '../types/crm';

export function listContacts(accountId: number, signal?: AbortSignal) {
  return requestJson<{ contacts: Contact[] }>(`/api/contacts?accountId=${accountId}`, {
    signal,
    cache: 'no-store',
  });
}

export function createContact(accountId: number, input: ContactInput) {
  return requestJson<{ contact: Contact }>('/api/contacts', {
    method: 'POST',
    body: JSON.stringify({ accountId, ...input }),
  });
}

export function updateContact(id: number, input: ContactInput) {
  return requestJson<{ contact: Contact }>(`/api/contacts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteContact(id: number) {
  return requestJson<void>(`/api/contacts/${id}`, { method: 'DELETE' });
}
