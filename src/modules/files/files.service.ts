import { pool } from '../../db/pool.js';
import { deleteRow, insertRow, isForeignKeyViolation, updateRow } from '../../lib/http.js';
import type { CreateFileInput, UpdateFileInput } from './files.schema.js';

export interface AccountFile {
  id: number;
  accountId: number;
  fileName: string;
  description: string | null;
  url: string;
  createdAt: string;
}

interface FileRow {
  id: string;
  account_id: string;
  file_name: string;
  description: string | null;
  url: string;
  created_at: Date;
}

const columns = {
  accountId: 'account_id',
  fileName: 'file_name',
  description: 'description',
  url: 'url',
};
const updatableColumns: Record<string, string> = { ...columns };
delete updatableColumns.accountId;

const SELECT = 'SELECT id, account_id, file_name, description, url, created_at FROM files';

function toFile(row: FileRow): AccountFile {
  return {
    id: Number(row.id),
    accountId: Number(row.account_id),
    fileName: row.file_name,
    description: row.description,
    url: row.url,
    createdAt: row.created_at.toISOString(),
  };
}

/** Thrown when adding a file to an account that doesn't exist. */
export class UnknownAccountError extends Error {}

export async function listFiles(accountId: number): Promise<AccountFile[]> {
  const { rows } = await pool.query<FileRow>(
    `${SELECT} WHERE account_id = $1 ORDER BY created_at DESC, id DESC`,
    [accountId],
  );
  return rows.map(toFile);
}

export async function getFile(id: number): Promise<AccountFile | null> {
  const { rows } = await pool.query<FileRow>(`${SELECT} WHERE id = $1`, [id]);
  return rows[0] ? toFile(rows[0]) : null;
}

export async function createFile(input: CreateFileInput): Promise<AccountFile> {
  try {
    return (await getFile(await insertRow('files', columns, input)))!;
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new UnknownAccountError();
    throw err;
  }
}

export async function updateFile(id: number, input: UpdateFileInput): Promise<AccountFile | null> {
  // files has no updated_at column.
  if (!(await updateRow('files', id, updatableColumns, input, { touch: false }))) return null;
  return getFile(id);
}

export function deleteFile(id: number): Promise<boolean> {
  return deleteRow('files', id);
}
