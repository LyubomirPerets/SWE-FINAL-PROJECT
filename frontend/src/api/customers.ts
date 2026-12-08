import { requestJson } from './client';
import type { Account } from '../types/crm';
import type { Customer, CustomerInput, EditableStatus } from '../types/customer';

export function listCustomers(signal?: AbortSignal) {
  return requestJson<{ customers: Customer[] }>('/api/customers', { signal, cache: 'no-store' });
}

export function createCustomer(input: CustomerInput) {
  return requestJson<{ customer: Customer }>('/api/customers', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateCustomer(id: number, input: CustomerInput) {
  return requestJson<{ customer: Customer }>(`/api/customers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteCustomer(id: number) {
  return requestJson<void>(`/api/customers/${id}`, { method: 'DELETE' });
}

/** Moves a customer to another pipeline stage. */
export function setCustomerStatus(id: number, status: EditableStatus) {
  return requestJson<{ customer: Customer }>(`/api/customers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

/** Sets (or, with null, clears) when to follow up next. YYYY-MM-DD. */
export function setFollowUp(id: number, followUpDate: string | null) {
  return requestJson<{ customer: Customer }>(`/api/customers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ followUpDate }),
  });
}

/** Turns an opportunity into an account, with a contact and their trade's service. */
export function convertCustomer(id: number) {
  return requestJson<{ customer: Customer; account: Account }>(`/api/customers/${id}/convert`, {
    method: 'POST',
  });
}
