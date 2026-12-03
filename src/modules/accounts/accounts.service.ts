import { pool } from '../../db/pool.js';
import { deleteRow, insertRow, isForeignKeyViolation, updateRow } from '../../lib/http.js';
import type { CreateAccountInput, UpdateAccountInput, accountStatuses } from './accounts.schema.js';

export interface AccountService {
  id: number;
  name: string;
  price: number;
}

export interface Account {
  id: number;
  isBusiness: boolean;
  name: string;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  /** 'expired' once endDate has passed, whatever was stored. */
  status: (typeof accountStatuses)[number];
  /** YYYY-MM-DD */
  startDate: string | null;
  /** YYYY-MM-DD */
  endDate: string | null;
  contactCount: number;
  services: AccountService[];
  createdAt: string;
  updatedAt: string;
}

interface AccountRow {
  id: string;
  is_business: boolean;
  name: string;
  address_1: string | null;
  address_2: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  status: Account['status'];
  start_date: string | null;
  end_date: string | null;
  contact_count: string;
  services: { id: number; name: string; price: string }[];
  created_at: Date;
  updated_at: Date;
}

const columns = {
  isBusiness: 'is_business',
  name: 'name',
  address1: 'address_1',
  address2: 'address_2',
  city: 'city',
  state: 'state',
  zipcode: 'zipcode',
  status: 'status',
  startDate: 'start_date',
  endDate: 'end_date',
};

const SELECT = `SELECT a.id, a.is_business, a.name, a.address_1, a.address_2, a.city, a.state,
  a.zipcode, a.created_at, a.updated_at,
  CASE WHEN a.end_date < CURRENT_DATE THEN 'expired' ELSE a.status END AS status,
  to_char(a.start_date, 'YYYY-MM-DD') AS start_date,
  to_char(a.end_date, 'YYYY-MM-DD') AS end_date,
  (SELECT count(*) FROM contacts c WHERE c.account_id = a.id) AS contact_count,
  COALESCE((
    SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'price', s.price)
                    ORDER BY lower(s.name))
    FROM account_services l JOIN services s ON s.id = l.service_id
    WHERE l.account_id = a.id
  ), '[]') AS services
  FROM accounts a`;

function toAccount(row: AccountRow): Account {
  return {
    id: Number(row.id),
    isBusiness: row.is_business,
    name: row.name,
    address1: row.address_1,
    address2: row.address_2,
    city: row.city,
    state: row.state,
    zipcode: row.zipcode,
    status: row.status,
    startDate: row.start_date,
    endDate: row.end_date,
    contactCount: Number(row.contact_count),
    services: row.services.map((s) => ({ id: s.id, name: s.name, price: Number(s.price) })),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Thrown when a service id in a services update doesn't exist. */
export class UnknownServiceError extends Error {}
/** Thrown when an update would put the end date before the start date. */
export class TermOrderError extends Error {}

export async function listAccounts(): Promise<Account[]> {
  const { rows } = await pool.query<AccountRow>(`${SELECT} ORDER BY lower(a.name), a.id`);
  return rows.map(toAccount);
}

export async function getAccount(id: number): Promise<Account | null> {
  const { rows } = await pool.query<AccountRow>(`${SELECT} WHERE a.id = $1`, [id]);
  return rows[0] ? toAccount(rows[0]) : null;
}

export async function accountExists(id: number): Promise<boolean> {
  const { rowCount } = await pool.query('SELECT 1 FROM accounts WHERE id = $1', [id]);
  return (rowCount ?? 0) > 0;
}

export async function createAccount(input: CreateAccountInput): Promise<Account> {
  return (await getAccount(await insertRow('accounts', columns, input)))!;
}

export async function updateAccount(
  id: number,
  input: UpdateAccountInput,
): Promise<Account | null> {
  try {
    if (!(await updateRow('accounts', id, columns, input))) return null;
  } catch (err) {
    const e = err as { code?: string; constraint?: string };
    if (e.code === '23514' && e.constraint === 'accounts_term_order') throw new TermOrderError();
    throw err;
  }
  return getAccount(id);
}

/**
 * Renews for one more year and marks the account 'renewed'. The new term starts the day
 * after the current one ends, or today if there's no end date or it has already passed.
 */
export async function renewAccount(id: number): Promise<Account | null> {
  const { rowCount } = await pool.query(
    `UPDATE accounts SET status = 'renewed',
       start_date = t.start, end_date = t.start + INTERVAL '1 year' - INTERVAL '1 day',
       updated_at = now()
     FROM (SELECT id, CASE WHEN end_date >= CURRENT_DATE THEN end_date + 1
                           ELSE CURRENT_DATE END AS start
           FROM accounts WHERE id = $1) t
     WHERE accounts.id = t.id`,
    [id],
  );
  return rowCount ? getAccount(id) : null;
}

/** Deleting an account also deletes its contacts, files, service links and interactions. */
export function deleteAccount(id: number): Promise<boolean> {
  return deleteRow('accounts', id);
}

/** Replaces the account's services with exactly `serviceIds`. Returns null if no such account. */
export async function setAccountServices(
  id: number,
  serviceIds: number[],
): Promise<Account | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock the account row so two saves at once can't interleave.
    const found = await client.query('SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE', [id]);
    if (found.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const ids = [...new Set(serviceIds)];
    await client.query(
      'DELETE FROM account_services WHERE account_id = $1 AND NOT (service_id = ANY($2::bigint[]))',
      [id, ids],
    );
    await client.query(
      `INSERT INTO account_services (account_id, service_id)
       SELECT $1, unnest($2::bigint[])
       ON CONFLICT ON CONSTRAINT account_services_unique DO NOTHING`,
      [id, ids],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    if (isForeignKeyViolation(err)) throw new UnknownServiceError();
    throw err;
  } finally {
    client.release();
  }
  return getAccount(id);
}
