import { requestJson } from './client';
import type { Job } from '../types/jobs';
import type { Quote, QuoteInput } from '../types/quotes';

export function listQuotes(
  filter: { customerId?: number; accountId?: number } = {},
  signal?: AbortSignal,
) {
  const query = new URLSearchParams();
  if (filter.customerId !== undefined) query.set('customerId', String(filter.customerId));
  if (filter.accountId !== undefined) query.set('accountId', String(filter.accountId));
  const qs = query.size ? `?${query}` : '';
  return requestJson<{ quotes: Quote[] }>(`/api/quotes${qs}`, { signal, cache: 'no-store' });
}

export function createQuote(input: QuoteInput) {
  return requestJson<{ quote: Quote }>('/api/quotes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateQuote(id: number, input: Omit<QuoteInput, 'customerId' | 'accountId'>) {
  return requestJson<{ quote: Quote }>(`/api/quotes/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

/** Emails it to the lead or the account's contacts, and marks a draft as sent. */
export function emailQuote(id: number) {
  return requestJson<{ quote: Quote; sentTo: string[] }>(`/api/quotes/${id}/email`, {
    method: 'POST',
  });
}

export function sendQuote(id: number) {
  return requestJson<{ quote: Quote }>(`/api/quotes/${id}/send`, { method: 'POST' });
}

/** With scheduledAt (an account's quote only), books the visit too. */
export function acceptQuote(
  id: number,
  schedule?: { scheduledAt: string; assignedTo: number | null },
) {
  return requestJson<{ quote: Quote; job: Job | null }>(`/api/quotes/${id}/accept`, {
    method: 'POST',
    body: JSON.stringify(schedule ?? {}),
  });
}

export function declineQuote(id: number) {
  return requestJson<{ quote: Quote }>(`/api/quotes/${id}/decline`, { method: 'POST' });
}

export function deleteQuote(id: number) {
  return requestJson<void>(`/api/quotes/${id}`, { method: 'DELETE' });
}

// The customer's side, in the portal.
export function answerQuote(id: number, answer: 'accept' | 'decline') {
  return requestJson<{ quote: Quote }>(`/api/portal/quotes/${id}/${answer}`, { method: 'POST' });
}
