import { pool } from '../../db/pool.js';
import { tradeName } from '../../lib/trades.js';
import type {
  CreateCustomerInput,
  UpdateCustomerInput,
  customerStatuses,
} from './customers.schema.js';

export interface Customer {
  id: number;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  service: CreateCustomerInput['service'];
  status: (typeof customerStatuses)[number];
  preferredContact: CreateCustomerInput['preferredContact'];
  followUpDate: string | null;
  notes: string | null;
  createdBy: number | null;
  /** The account this customer was converted into, if any. */
  accountId: number | null;
  convertedAt: string | null;
  /** When the customer was marked lost; null unless they're lost now. */
  lostAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface CustomerRow {
  id: string;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  service: Customer['service'];
  status: Customer['status'];
  preferred_contact: Customer['preferredContact'];
  follow_up_date: string | null;
  notes: string | null;
  created_by: string | null;
  account_id: string | null;
  converted_at: Date | null;
  lost_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

// API field name -> column name, for fields the client may write.
const columns = {
  firstName: 'first_name',
  lastName: 'last_name',
  email: 'email',
  phone: 'phone',
  address: 'address',
  service: 'service',
  status: 'status',
  preferredContact: 'preferred_contact',
  followUpDate: 'follow_up_date',
  notes: 'notes',
} as const satisfies Record<keyof UpdateCustomerInput, string>;

// Return DATE as 'YYYY-MM-DD' text so time zones can't shift it by a day.
const SELECT = `SELECT id, first_name, last_name, email, phone, address, service, status,
  preferred_contact, to_char(follow_up_date, 'YYYY-MM-DD') AS follow_up_date, notes,
  created_by, account_id, converted_at, lost_at, created_at, updated_at FROM customers`;

function toCustomer(row: CustomerRow): Customer {
  return {
    id: Number(row.id),
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    address: row.address,
    service: row.service,
    status: row.status,
    preferredContact: row.preferred_contact,
    followUpDate: row.follow_up_date,
    notes: row.notes,
    createdBy: row.created_by === null ? null : Number(row.created_by),
    accountId: row.account_id === null ? null : Number(row.account_id),
    convertedAt: row.converted_at?.toISOString() ?? null,
    lostAt: row.lost_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Thrown when an update would leave a customer with neither email nor phone. */
export class MissingContactMethodError extends Error {}
/** Thrown when changing the stage of a customer who has already been converted. */
export class AlreadyConvertedError extends Error {}
/** Thrown when converting a customer who isn't an opportunity yet. */
export class NotAnOpportunityError extends Error {}

function isContactMethodViolation(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23514' && e.constraint === 'customers_contact_method';
}

export async function listCustomers(): Promise<Customer[]> {
  const { rows } = await pool.query<CustomerRow>(`${SELECT} ORDER BY created_at DESC, id DESC`);
  return rows.map(toCustomer);
}

export async function getCustomer(id: number): Promise<Customer | null> {
  const { rows } = await pool.query<CustomerRow>(`${SELECT} WHERE id = $1`, [id]);
  return rows[0] ? toCustomer(rows[0]) : null;
}

export async function createCustomer(
  input: CreateCustomerInput,
  createdBy: number,
): Promise<Customer> {
  const fields = Object.keys(columns) as (keyof typeof columns)[];
  const names = [...fields.map((f) => columns[f]), 'created_by'];
  const values = [...fields.map((f) => input[f] ?? null), createdBy];
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO customers (${names.join(', ')}, lost_at)
     VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')},
             CASE WHEN $${fields.indexOf('status') + 1} = 'lost' THEN now() END) RETURNING id`,
    values,
  );
  return (await getCustomer(Number(rows[0]!.id)))!;
}

export async function updateCustomer(
  id: number,
  input: UpdateCustomerInput,
): Promise<Customer | null> {
  const fields = (Object.keys(input) as (keyof typeof columns)[]).filter(
    (f) => input[f] !== undefined,
  );
  if (input.status !== undefined) {
    const current = await getCustomer(id);
    if (!current) return null;
    if (current.status === 'converted') throw new AlreadyConvertedError();
  }
  if (fields.length > 0) {
    const sets = fields.map((f, i) => `${columns[f]} = $${i + 2}`);
    // Stamp when a customer is lost (kept if they stay lost); reopening them clears it.
    const statusParam = fields.indexOf('status') + 2;
    if (statusParam > 1) {
      sets.push(`lost_at = CASE WHEN $${statusParam} = 'lost' THEN COALESCE(lost_at, now()) END`);
    }
    try {
      const { rowCount } = await pool.query(
        `UPDATE customers SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`,
        [id, ...fields.map((f) => input[f] ?? null)],
      );
      if (rowCount === 0) return null;
    } catch (err) {
      if (isContactMethodViolation(err)) throw new MissingContactMethodError();
      throw err;
    }
  }
  return getCustomer(id);
}

export async function deleteCustomer(id: number): Promise<boolean> {
  const { rowCount } = await pool.query('DELETE FROM customers WHERE id = $1', [id]);
  return (rowCount ?? 0) > 0;
}

/**
 * Turns an opportunity into a real account: creates the account (a one-year term starting
 * today), a contact with the customer's details, and a subscription to the catalog service
 * for their trade, then marks the customer converted. All or nothing.
 * Returns null if there's no such customer.
 */
export async function convertCustomer(
  id: number,
): Promise<{ customer: Customer; accountId: number } | null> {
  const client = await pool.connect();
  let accountId: number;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<CustomerRow>(`${SELECT} WHERE id = $1 FOR UPDATE`, [id]);
    const row = rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return null;
    }
    if (row.status === 'converted') throw new AlreadyConvertedError();
    if (row.status !== 'opportunity') throw new NotAnOpportunityError();

    const account = await client.query<{ id: string }>(
      `INSERT INTO accounts (is_business, name, address_1, status, start_date, end_date)
       VALUES (false, $1, $2, 'new', CURRENT_DATE, CURRENT_DATE + INTERVAL '1 year' - INTERVAL '1 day')
       RETURNING id`,
      [`${row.first_name} ${row.last_name}`, row.address],
    );
    accountId = Number(account.rows[0]!.id);
    await client.query(
      `INSERT INTO contacts (account_id, first_name, last_name, phone, email_address, address_1)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [accountId, row.first_name, row.last_name, row.phone, row.email, row.address],
    );
    // Subscribe to the matching catalog service, if the catalog has it.
    await client.query(
      `INSERT INTO account_services (account_id, service_id)
       SELECT $1, id FROM services WHERE name = $2`,
      [accountId, tradeName(row.service)],
    );
    await client.query(
      `UPDATE customers SET status = 'converted', account_id = $2, converted_at = now(),
         updated_at = now() WHERE id = $1`,
      [id, accountId],
    );
    // Their quotes follow them to the new account.
    await client.query(
      `UPDATE quotes SET account_id = $2, customer_id = NULL, updated_at = now()
        WHERE customer_id = $1`,
      [id, accountId],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return { customer: (await getCustomer(id))!, accountId };
}
