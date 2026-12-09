import { pool } from '../../db/pool.js';
import { deleteRow, insertRow, isForeignKeyViolation, updateRow } from '../../lib/http.js';
import type { CreateContactInput, UpdateContactInput } from './contacts.schema.js';

export interface Contact {
  id: number;
  accountId: number;
  accountName: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  emailAddress: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ContactRow {
  id: string;
  account_id: string;
  account_name: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  email_address: string | null;
  address_1: string | null;
  address_2: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  created_at: Date;
  updated_at: Date;
}

const columns = {
  accountId: 'account_id',
  firstName: 'first_name',
  lastName: 'last_name',
  phone: 'phone',
  emailAddress: 'email_address',
  address1: 'address_1',
  address2: 'address_2',
  city: 'city',
  state: 'state',
  zipcode: 'zipcode',
};
// accountId is fixed after creation.
const updatableColumns: Record<string, string> = { ...columns };
delete updatableColumns.accountId;

const SELECT = `SELECT c.id, c.account_id, a.name AS account_name, c.first_name, c.last_name,
  c.phone, c.email_address, c.address_1, c.address_2, c.city, c.state, c.zipcode,
  c.created_at, c.updated_at
  FROM contacts c JOIN accounts a ON a.id = c.account_id`;

function toContact(row: ContactRow): Contact {
  return {
    id: Number(row.id),
    accountId: Number(row.account_id),
    accountName: row.account_name,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    emailAddress: row.email_address,
    address1: row.address_1,
    address2: row.address_2,
    city: row.city,
    state: row.state,
    zipcode: row.zipcode,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Thrown when creating a contact for an account that doesn't exist. */
export class UnknownAccountError extends Error {}

export async function listContacts(accountId?: number): Promise<Contact[]> {
  const where = accountId === undefined ? '' : 'WHERE c.account_id = $1';
  const { rows } = await pool.query<ContactRow>(
    `${SELECT} ${where} ORDER BY lower(c.last_name), lower(c.first_name), c.id`,
    accountId === undefined ? [] : [accountId],
  );
  return rows.map(toContact);
}

export async function getContact(id: number): Promise<Contact | null> {
  const { rows } = await pool.query<ContactRow>(`${SELECT} WHERE c.id = $1`, [id]);
  return rows[0] ? toContact(rows[0]) : null;
}

export async function createContact(input: CreateContactInput): Promise<Contact> {
  try {
    return (await getContact(await insertRow('contacts', columns, input)))!;
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new UnknownAccountError();
    throw err;
  }
}

export async function updateContact(
  id: number,
  input: UpdateContactInput,
): Promise<Contact | null> {
  if (!(await updateRow('contacts', id, updatableColumns, input))) return null;
  return getContact(id);
}

/** Deleting a contact also deletes its interaction log entries. */
export function deleteContact(id: number): Promise<boolean> {
  return deleteRow('contacts', id);
}
