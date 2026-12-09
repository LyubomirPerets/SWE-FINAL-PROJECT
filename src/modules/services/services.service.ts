import { pool } from '../../db/pool.js';
import { deleteRow, insertRow, isForeignKeyViolation, updateRow } from '../../lib/http.js';
import type { CreateServiceInput, UpdateServiceInput } from './services.schema.js';

export interface Service {
  id: number;
  name: string;
  description: string | null;
  price: number;
  /** How many accounts subscribe to it. A service in use can't be deleted. */
  accountCount: number;
  createdAt: string;
  updatedAt: string;
}

interface ServiceRow {
  id: string;
  name: string;
  description: string | null;
  price: string;
  account_count: string;
  created_at: Date;
  updated_at: Date;
}

const columns = { name: 'name', description: 'description', price: 'price' };

const SELECT = `SELECT s.id, s.name, s.description, s.price, s.created_at, s.updated_at,
  (SELECT count(*) FROM account_services l WHERE l.service_id = s.id) AS account_count
  FROM services s`;

export function toService(row: ServiceRow): Service {
  return {
    id: Number(row.id),
    name: row.name,
    description: row.description,
    price: Number(row.price),
    accountCount: Number(row.account_count),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Thrown when a name is already used by another service. */
export class ServiceNameTakenError extends Error {}
/** Thrown when deleting a service that accounts still subscribe to. */
export class ServiceInUseError extends Error {}

const isNameTaken = (err: unknown) =>
  (err as { code?: string }).code === '23505' &&
  (err as { constraint?: string }).constraint === 'services_name_key';

export async function listServices(): Promise<Service[]> {
  const { rows } = await pool.query<ServiceRow>(`${SELECT} ORDER BY lower(s.name)`);
  return rows.map(toService);
}

export async function getService(id: number): Promise<Service | null> {
  const { rows } = await pool.query<ServiceRow>(`${SELECT} WHERE s.id = $1`, [id]);
  return rows[0] ? toService(rows[0]) : null;
}

export async function createService(input: CreateServiceInput): Promise<Service> {
  try {
    return (await getService(await insertRow('services', columns, input)))!;
  } catch (err) {
    if (isNameTaken(err)) throw new ServiceNameTakenError();
    throw err;
  }
}

export async function updateService(
  id: number,
  input: UpdateServiceInput,
): Promise<Service | null> {
  try {
    if (!(await updateRow('services', id, columns, input))) return null;
  } catch (err) {
    if (isNameTaken(err)) throw new ServiceNameTakenError();
    throw err;
  }
  return getService(id);
}

export async function deleteService(id: number): Promise<boolean> {
  try {
    return await deleteRow('services', id);
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new ServiceInUseError();
    throw err;
  }
}
