// Small helpers shared by the route modules.
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';

type Handler = (req: Request, res: Response) => Promise<void>;

/** Passes errors from an async handler to the Express error handler. */
export const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

/** A positive integer id, from a URL param or a query string. */
export const idSchema = (label: string) =>
  z.coerce.number().int(`Invalid ${label}`).positive(`Invalid ${label}`);

export const idParamsSchema = z.object({ id: idSchema('id') });

/** Optional text: empty strings from forms become null, which also clears the field. */
export const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max).nullable().optional(),
  );

/** Postgres error codes we turn into 4xx responses. */
export const isForeignKeyViolation = (err: unknown) => (err as { code?: string }).code === '23503';
export const isUniqueViolation = (err: unknown) => (err as { code?: string }).code === '23505';

type Columns = Record<string, string>;

/** INSERT the given API fields (mapped through `columns`) and return the new id. */
export async function insertRow(
  table: string,
  columns: Columns,
  input: Record<string, unknown>,
): Promise<number> {
  const fields = Object.keys(columns).filter((f) => input[f] !== undefined);
  const names = fields.map((f) => columns[f]!);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO ${table} (${names.join(', ')})
     VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    fields.map((f) => input[f] ?? null),
  );
  return Number(rows[0]!.id);
}

/**
 * UPDATE only the fields that were sent. Returns false if no row has that id.
 * Sets updated_at too when the table has one.
 */
export async function updateRow(
  table: string,
  id: number,
  columns: Columns,
  input: Record<string, unknown>,
  { touch = true } = {},
): Promise<boolean> {
  const fields = Object.keys(columns).filter((f) => input[f] !== undefined);
  if (fields.length === 0) {
    const { rowCount } = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
    return (rowCount ?? 0) > 0;
  }
  const sets = fields.map((f, i) => `${columns[f]} = $${i + 2}`);
  if (touch) sets.push('updated_at = now()');
  const { rowCount } = await pool.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = $1`, [
    id,
    ...fields.map((f) => input[f] ?? null),
  ]);
  return (rowCount ?? 0) > 0;
}

export async function deleteRow(table: string, id: number): Promise<boolean> {
  const { rowCount } = await pool.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
  return (rowCount ?? 0) > 0;
}
