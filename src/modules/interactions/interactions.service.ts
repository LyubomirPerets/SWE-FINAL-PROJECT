import { pool } from '../../db/pool.js';
import { deleteRow, insertRow, isForeignKeyViolation } from '../../lib/http.js';
import type { CreateInteractionInput, interactionTypes } from './interactions.schema.js';

export interface Interaction {
  id: number;
  contactId: number;
  contactName: string;
  accountId: number;
  type: (typeof interactionTypes)[number];
  notes: string | null;
  createdAt: string;
}

interface InteractionRow {
  id: string;
  contact_id: string;
  first_name: string;
  last_name: string;
  account_id: string;
  type: Interaction['type'];
  notes: string | null;
  created_at: Date;
}

const columns = { contactId: 'contact_id', type: 'type', notes: 'notes' };

const SELECT = `SELECT l.id, l.contact_id, c.first_name, c.last_name, c.account_id, l.type,
  l.notes, l.created_at
  FROM interaction_log l JOIN contacts c ON c.id = l.contact_id`;

function toInteraction(row: InteractionRow): Interaction {
  return {
    id: Number(row.id),
    contactId: Number(row.contact_id),
    contactName: `${row.first_name} ${row.last_name}`,
    accountId: Number(row.account_id),
    type: row.type,
    notes: row.notes,
    createdAt: row.created_at.toISOString(),
  };
}

/** Thrown when logging an interaction for a contact that doesn't exist. */
export class UnknownContactError extends Error {}

/** Newest first, for one account (all its contacts) or one contact. */
export async function listInteractions(
  scope: { accountId: number } | { contactId: number },
): Promise<Interaction[]> {
  const [where, value] =
    'accountId' in scope ? ['c.account_id', scope.accountId] : ['l.contact_id', scope.contactId];
  const { rows } = await pool.query<InteractionRow>(
    `${SELECT} WHERE ${where} = $1 ORDER BY l.created_at DESC, l.id DESC`,
    [value],
  );
  return rows.map(toInteraction);
}

export async function getInteraction(id: number): Promise<Interaction | null> {
  const { rows } = await pool.query<InteractionRow>(`${SELECT} WHERE l.id = $1`, [id]);
  return rows[0] ? toInteraction(rows[0]) : null;
}

export async function createInteraction(input: CreateInteractionInput): Promise<Interaction> {
  try {
    return (await getInteraction(await insertRow('interaction_log', columns, input)))!;
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new UnknownContactError();
    throw err;
  }
}

export function deleteInteraction(id: number): Promise<boolean> {
  return deleteRow('interaction_log', id);
}
