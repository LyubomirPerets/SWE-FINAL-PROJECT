import { requestJson } from './client';
import type { HistoryEntry } from '../types/history';

export type HistoryQuery = { accountId: number } | { customerId: number };

export function getHistory(query: HistoryQuery, signal?: AbortSignal) {
  const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)])).toString();
  return requestJson<{ history: HistoryEntry[] }>(`/api/history?${qs}`, {
    signal,
    cache: 'no-store',
  });
}
