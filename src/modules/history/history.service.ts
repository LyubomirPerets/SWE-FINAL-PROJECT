// Change history: who changed what on leads, accounts, jobs, invoices and quotes.
// Routes call record() after a write succeeds. Each entity has a snapshot of the fields worth
// showing; an update stores only the fields whose values differ.
import { pool } from '../../db/pool.js';
import { tradeName } from '../../lib/trades.js';
import type { Account } from '../accounts/accounts.service.js';
import type { Customer } from '../customers/customers.service.js';
import type { Invoice } from '../invoices/invoices.service.js';
import type { Job } from '../jobs/jobs.service.js';
import { BUSINESS_TZ } from '../metrics/metrics.service.js';
import type { Quote } from '../quotes/quotes.service.js';

export type HistoryAction = 'created' | 'updated' | 'deleted' | 'converted';
type Value = string | number | boolean | null;
type Snapshot = Record<string, Value>;

interface Subject {
  entity: 'customer' | 'account' | 'job' | 'invoice' | 'quote';
  entityId: number;
  accountId: number | null;
  customerId: number | null;
  label: string;
  snapshot: Snapshot;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    timeZone: BUSINESS_TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

// ---- What's tracked, per entity ---------------------------------------------------------

export const subjects = {
  customer: (c: Customer): Subject => ({
    entity: 'customer',
    entityId: c.id,
    accountId: c.accountId,
    customerId: c.id,
    label: `${c.firstName} ${c.lastName}`,
    snapshot: {
      firstName: c.firstName,
      lastName: c.lastName,
      email: c.email,
      phone: c.phone,
      address: c.address,
      service: c.service,
      status: c.status,
      preferredContact: c.preferredContact,
      followUpDate: c.followUpDate,
      notes: c.notes,
    },
  }),
  account: (a: Account): Subject => ({
    entity: 'account',
    entityId: a.id,
    accountId: a.id,
    customerId: null,
    label: a.name,
    snapshot: {
      name: a.name,
      isBusiness: a.isBusiness,
      address1: a.address1,
      address2: a.address2,
      city: a.city,
      state: a.state,
      zipcode: a.zipcode,
      status: a.status,
      startDate: a.startDate,
      endDate: a.endDate,
      services:
        a.services
          .map((s) => s.name)
          .sort()
          .join(', ') || null,
    },
  }),
  job: (j: Job): Subject => ({
    entity: 'job',
    entityId: j.id,
    accountId: j.accountId,
    customerId: null,
    label: `${tradeName(j.serviceType)} visit on ${when(j.scheduledAt)}`,
    snapshot: {
      serviceType: j.serviceType,
      scheduledAt: j.scheduledAt,
      technician: j.technicianName,
      status: j.status,
      notes: j.notes,
    },
  }),
  invoice: (i: Invoice): Subject => ({
    entity: 'invoice',
    entityId: i.id,
    accountId: i.accountId,
    customerId: null,
    label: `for the ${tradeName(i.serviceType)} visit on ${when(i.jobScheduledAt)}`,
    snapshot: { amountCents: i.amountCents, description: i.description, status: i.status },
  }),
  quote: (q: Quote): Subject => ({
    entity: 'quote',
    entityId: q.id,
    accountId: q.accountId,
    customerId: q.customerId,
    label: `${q.number}: ${q.title}`,
    snapshot: {
      title: q.title,
      serviceType: q.serviceType,
      status: q.status,
      totalCents: q.totalCents,
      validUntil: q.validUntil,
      notes: q.notes,
      lines: q.lines
        .map((l) => `${l.quantity} × ${l.description} @ ${(l.unitPriceCents / 100).toFixed(2)}`)
        .join('; '),
    },
  }),
};

/** Fields whose values differ, as { field: { from, to } }. */
export function diff(before: Snapshot, after: Snapshot) {
  const changes: Record<string, { from: Value; to: Value }> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const from = before[key] ?? null;
    const to = after[key] ?? null;
    if (from !== to) changes[key] = { from, to };
  }
  return changes;
}

/** Who did it: a user id, or a name for things done by the system (e.g. Stripe). */
export type Actor = { userId: number } | { system: string };

/**
 * Records a change. `before` is null for created, `after` null for deleted.
 * Never throws: a history row failing to save mustn't fail the change itself.
 */
export async function record(
  action: HistoryAction,
  actor: Actor,
  before: Subject | null,
  after: Subject | null,
): Promise<void> {
  const subject = after ?? before;
  if (!subject) return;
  const changes =
    action === 'updated' || action === 'converted'
      ? diff(before?.snapshot ?? {}, after?.snapshot ?? {})
      : {};
  if (action === 'updated' && Object.keys(changes).length === 0) return;
  try {
    await pool.query(
      `INSERT INTO audit_log (entity, entity_id, account_id, customer_id, action, label, changes,
         user_id, actor)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
         COALESCE($9, (SELECT name FROM users WHERE id = $8), 'Someone'))`,
      [
        subject.entity,
        subject.entityId,
        // A conversion belongs to both the lead's history and the new account's.
        after?.accountId ?? before?.accountId ?? null,
        after?.customerId ?? before?.customerId ?? null,
        action,
        subject.label,
        JSON.stringify(changes),
        'userId' in actor ? actor.userId : null,
        'system' in actor ? actor.system : null,
      ],
    );
  } catch (err) {
    console.error('Could not record change history:', err);
  }
}

// ---- Reading it -------------------------------------------------------------------------

export interface HistoryEntry {
  id: number;
  entity: Subject['entity'];
  entityId: number;
  action: HistoryAction;
  label: string;
  changes: Record<string, { from: Value; to: Value }>;
  actor: string;
  createdAt: string;
}

interface HistoryRow {
  id: string;
  entity: Subject['entity'];
  entity_id: string;
  action: HistoryAction;
  label: string;
  changes: HistoryEntry['changes'];
  actor: string;
  created_at: Date;
}

const toEntry = (r: HistoryRow): HistoryEntry => ({
  id: Number(r.id),
  entity: r.entity,
  entityId: Number(r.entity_id),
  action: r.action,
  label: r.label,
  changes: r.changes,
  actor: r.actor,
  createdAt: r.created_at.toISOString(),
});

const LIMIT = 200;

/**
 * Everything that happened on an account: the account, its jobs, invoices and quotes,
 * and its history as a lead before it converted. Newest first.
 */
export async function accountHistory(accountId: number): Promise<HistoryEntry[]> {
  const { rows } = await pool.query<HistoryRow>(
    `SELECT * FROM audit_log
      WHERE account_id = $1
         OR customer_id IN (SELECT id FROM customers WHERE account_id = $1)
      ORDER BY created_at DESC, id DESC LIMIT ${LIMIT}`,
    [accountId],
  );
  return rows.map(toEntry);
}

/** A lead's history, including their quotes. Newest first. */
export async function customerHistory(customerId: number): Promise<HistoryEntry[]> {
  const { rows } = await pool.query<HistoryRow>(
    `SELECT * FROM audit_log WHERE customer_id = $1
      ORDER BY created_at DESC, id DESC LIMIT ${LIMIT}`,
    [customerId],
  );
  return rows.map(toEntry);
}

/** One job's or invoice's history. Newest first. */
export async function entityHistory(
  entity: Subject['entity'],
  entityId: number,
): Promise<HistoryEntry[]> {
  const { rows } = await pool.query<HistoryRow>(
    `SELECT * FROM audit_log WHERE entity = $1 AND entity_id = $2
      ORDER BY created_at DESC, id DESC LIMIT ${LIMIT}`,
    [entity, entityId],
  );
  return rows.map(toEntry);
}
