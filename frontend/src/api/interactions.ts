import { requestJson } from './client';
import type { Interaction, InteractionInput } from '../types/crm';

/** Every interaction with the account's contacts, newest first. */
export function listAccountInteractions(accountId: number, signal?: AbortSignal) {
  return requestJson<{ interactions: Interaction[] }>(`/api/interactions?accountId=${accountId}`, {
    signal,
    cache: 'no-store',
  });
}

export function createInteraction(input: InteractionInput) {
  return requestJson<{ interaction: Interaction }>('/api/interactions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function deleteInteraction(id: number) {
  return requestJson<void>(`/api/interactions/${id}`, { method: 'DELETE' });
}
