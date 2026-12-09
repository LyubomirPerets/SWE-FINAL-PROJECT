import { requestJson } from './client';

export type ImportKind = 'leads' | 'accounts';

export interface ImportRowResult {
  row: number;
  status: 'ok' | 'duplicate' | 'invalid' | 'imported';
  errors?: Record<string, string>;
  duplicateOf?: string;
  id?: number;
}

/** Without commit, only checks the rows. */
export function runImport(kind: ImportKind, rows: Record<string, string>[], commit: boolean) {
  return requestJson<{ results: ImportRowResult[]; imported: number }>(`/api/import/${kind}`, {
    method: 'POST',
    body: JSON.stringify({ rows, commit }),
  });
}
