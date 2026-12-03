import { requestJson } from './client';
import type { Service, ServiceInput } from '../types/crm';

export function listServices(signal?: AbortSignal) {
  return requestJson<{ services: Service[] }>('/api/services', { signal, cache: 'no-store' });
}

export function createService(input: ServiceInput) {
  return requestJson<{ service: Service }>('/api/services', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateService(id: number, input: ServiceInput) {
  return requestJson<{ service: Service }>(`/api/services/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteService(id: number) {
  return requestJson<void>(`/api/services/${id}`, { method: 'DELETE' });
}
