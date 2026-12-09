import { requestJson } from './client';
import type { AccountFile, FileInput } from '../types/crm';

export function listFiles(accountId: number, signal?: AbortSignal) {
  return requestJson<{ files: AccountFile[] }>(`/api/files?accountId=${accountId}`, {
    signal,
    cache: 'no-store',
  });
}

export function createFile(accountId: number, input: FileInput) {
  return requestJson<{ file: AccountFile }>('/api/files', {
    method: 'POST',
    body: JSON.stringify({ accountId, ...input }),
  });
}

export function updateFile(id: number, input: FileInput) {
  return requestJson<{ file: AccountFile }>(`/api/files/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteFile(id: number) {
  return requestJson<void>(`/api/files/${id}`, { method: 'DELETE' });
}
