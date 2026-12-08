import { requestJson } from './client';

/** Texts a contact (logged on their account) or a lead. */
export function sendText(to: { contactId: number } | { customerId: number }, body: string) {
  return requestJson<{ sentTo: string; delivered: boolean }>('/api/messages/text', {
    method: 'POST',
    body: JSON.stringify({ ...to, body }),
  });
}
