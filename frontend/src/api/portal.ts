import { requestJson } from './client';
import type { Job } from '../types/jobs';
import type {
  Invoice,
  PortalLead,
  PortalSummary,
  RequestInput,
  ServiceRequest,
} from '../types/portal';

export function getPortal(signal?: AbortSignal) {
  return requestJson<PortalSummary>('/api/portal', { signal, cache: 'no-store' });
}

/** Returns a request (customer has an account) or a lead (no account yet). */
export function sendRequest(input: RequestInput) {
  return requestJson<{ request?: ServiceRequest; lead?: PortalLead }>('/api/portal/requests', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function cancelRequest(id: number) {
  return requestJson<{ request: ServiceRequest }>(`/api/portal/requests/${id}`, {
    method: 'DELETE',
  });
}

// The office side.
export function listOpenRequests(signal?: AbortSignal) {
  return requestJson<{ requests: ServiceRequest[] }>('/api/service-requests?status=open', {
    signal,
    cache: 'no-store',
  });
}

export function scheduleRequest(
  id: number,
  input: { scheduledAt: string; assignedTo: number | null; notes?: string },
) {
  return requestJson<{ request: ServiceRequest; job: Job }>(
    `/api/service-requests/${id}/schedule`,
    { method: 'POST', body: JSON.stringify(input) },
  );
}

export function declineRequest(id: number, response: string) {
  return requestJson<{ request: ServiceRequest }>(`/api/service-requests/${id}/decline`, {
    method: 'POST',
    body: JSON.stringify({ response }),
  });
}

// Invoices: the office creates and voids them, customers pay them through Stripe.
export function createInvoice(input: { jobId: number; amount: string; description: string }) {
  return requestJson<{ invoice: Invoice }>('/api/invoices', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function voidInvoice(id: number) {
  return requestJson<{ invoice: Invoice }>(`/api/invoices/${id}/void`, { method: 'POST' });
}

/** The URL of Stripe's hosted payment page for this invoice. */
export function startCheckout(id: number) {
  return requestJson<{ url: string }>(`/api/portal/invoices/${id}/checkout`, { method: 'POST' });
}

/** Back from Stripe: checks the payment right away. */
export function confirmPayment(sessionId: string) {
  return requestJson<{ invoice: Invoice }>('/api/portal/invoices/confirm', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });
}
