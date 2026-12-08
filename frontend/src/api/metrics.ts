import { requestJson } from './client';
import type { ManagerSummary, RangeKey, TechnicianSummary } from '../types/metrics';

export function getManagerSummary(range: RangeKey, signal?: AbortSignal) {
  return requestJson<ManagerSummary>(`/api/metrics/summary?range=${range}`, {
    signal,
    cache: 'no-store',
  });
}

export function getTechnicianSummary(range: RangeKey, signal?: AbortSignal) {
  return requestJson<TechnicianSummary>(`/api/metrics/mine?range=${range}`, {
    signal,
    cache: 'no-store',
  });
}
