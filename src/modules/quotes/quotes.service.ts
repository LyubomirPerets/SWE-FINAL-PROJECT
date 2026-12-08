// Quotes: priced offers of work to a lead or an account. Drafts and sent quotes can be
// edited; accepted and declined ones are final. Totals are stored, so the pipeline sums fast.
import type { PoolClient } from 'pg';
import { pool } from '../../db/pool.js';
import type { TradeKey } from '../../lib/trades.js';
import { createJob, type Job } from '../jobs/jobs.service.js';
import type {
  CreateQuoteInput,
  ListQuotesQuery,
  QuoteLineInput,
  UpdateQuoteInput,
  quoteStatuses,
} from './quotes.schema.js';

export type QuoteStatus = (typeof quoteStatuses)[number];

export interface QuoteLine {
  id: number;
  description: string;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
}

export interface Quote {
  id: number;
  /** "Q-0012", for the customer to quote back. */
  number: string;
  customerId: number | null;
  accountId: number | null;
  /** The lead's or account's name. */
  recipientName: string;
  /** Lead stage, for quotes to leads. */
  leadStatus: string | null;
  serviceType: TradeKey;
  title: string;
  notes: string | null;
  status: QuoteStatus;
  totalCents: number;
  validUntil: string | null;
  sentAt: string | null;
  decidedAt: string | null;
  jobId: number | null;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
  lines: QuoteLine[];
}

interface QuoteRow {
  id: string;
  customer_id: string | null;
  account_id: string | null;
  recipient_name: string;
  lead_status: string | null;
  service_type: TradeKey;
  title: string;
  notes: string | null;
  status: QuoteStatus;
  total_cents: number;
  valid_until: string | null;
  sent_at: Date | null;
  decided_at: Date | null;
  job_id: string | null;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
  lines: { id: number; description: string; quantity: string; unit_price_cents: number }[];
}

/** Thrown when a quote's status doesn't allow the change (e.g. editing an accepted quote). */
export class QuoteStateError extends Error {}
/** Thrown when the lead, account or technician a quote points at doesn't exist. */
export class QuoteReferenceError extends Error {
  constructor(readonly field: 'customerId' | 'accountId' | 'assignedTo') {
    super(
      field === 'customerId'
        ? 'Lead not found'
        : field === 'accountId'
          ? 'Account not found'
          : 'Choose a technician',
    );
  }
}

const SELECT = `SELECT q.id, q.customer_id, q.account_id,
    COALESCE(a.name, c.first_name || ' ' || c.last_name) AS recipient_name,
    c.status AS lead_status, q.service_type, q.title, q.notes, q.status, q.total_cents,
    to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.sent_at, q.decided_at, q.job_id,
    q.created_by, q.created_at, q.updated_at,
    COALESCE((SELECT json_agg(json_build_object('id', l.id, 'description', l.description,
                'quantity', l.quantity, 'unit_price_cents', l.unit_price_cents)
                ORDER BY l.position)
              FROM quote_lines l WHERE l.quote_id = q.id), '[]') AS lines
  FROM quotes q
  LEFT JOIN accounts a ON a.id = q.account_id
  LEFT JOIN customers c ON c.id = q.customer_id`;

export const quoteNumber = (id: number) => `Q-${String(id).padStart(4, '0')}`;

/** A line's amount: quantity × unit price, to the cent. */
const lineCents = (quantity: number, unitPriceCents: number) =>
  Math.round(quantity * unitPriceCents);

function toQuote(row: QuoteRow): Quote {
  const id = Number(row.id);
  return {
    id,
    number: quoteNumber(id),
    customerId: row.customer_id === null ? null : Number(row.customer_id),
    accountId: row.account_id === null ? null : Number(row.account_id),
    recipientName: row.recipient_name,
    leadStatus: row.lead_status,
    serviceType: row.service_type,
    title: row.title,
    notes: row.notes,
    status: row.status,
    totalCents: row.total_cents,
    validUntil: row.valid_until,
    sentAt: row.sent_at?.toISOString() ?? null,
    decidedAt: row.decided_at?.toISOString() ?? null,
    jobId: row.job_id === null ? null : Number(row.job_id),
    createdBy: row.created_by === null ? null : Number(row.created_by),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    lines: row.lines.map((l) => {
      const quantity = Number(l.quantity);
      return {
        id: Number(l.id),
        description: l.description,
        quantity,
        unitPriceCents: l.unit_price_cents,
        amountCents: lineCents(quantity, l.unit_price_cents),
      };
    }),
  };
}

export async function listQuotes(query: ListQuotesQuery = {}): Promise<Quote[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (query.status) add('q.status = ?', query.status);
  if (query.customerId !== undefined) add('q.customer_id = ?', query.customerId);
  if (query.accountId !== undefined) add('q.account_id = ?', query.accountId);
  const { rows } = await pool.query<QuoteRow>(
    `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY q.updated_at DESC, q.id DESC`,
    params,
  );
  return rows.map(toQuote);
}

/** Quotes a customer may see in the portal: sent or decided, never drafts. */
export async function listQuotesForAccounts(accountIds: number[]): Promise<Quote[]> {
  if (accountIds.length === 0) return [];
  const { rows } = await pool.query<QuoteRow>(
    `${SELECT} WHERE q.account_id = ANY($1) AND q.status <> 'draft'
     ORDER BY q.sent_at DESC NULLS LAST, q.id DESC`,
    [accountIds],
  );
  return rows.map(toQuote);
}

export async function getQuote(id: number): Promise<Quote | null> {
  const { rows } = await pool.query<QuoteRow>(`${SELECT} WHERE q.id = $1`, [id]);
  return rows[0] ? toQuote(rows[0]) : null;
}

/** Replaces a quote's lines and stores the new total. */
async function writeLines(client: PoolClient, quoteId: number, lines: QuoteLineInput[]) {
  await client.query('DELETE FROM quote_lines WHERE quote_id = $1', [quoteId]);
  let total = 0;
  for (const [i, line] of lines.entries()) {
    const unit = Math.round(line.unitPrice * 100);
    total += lineCents(line.quantity, unit);
    await client.query(
      `INSERT INTO quote_lines (quote_id, position, description, quantity, unit_price_cents)
       VALUES ($1, $2, $3, $4, $5)`,
      [quoteId, i + 1, line.description, line.quantity, unit],
    );
  }
  await client.query('UPDATE quotes SET total_cents = $2 WHERE id = $1', [quoteId, total]);
}

async function inTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const isForeignKey = (err: unknown, column: string) => {
  const e = err as { code?: string; constraint?: string };
  return e.code === '23503' && (e.constraint ?? '').includes(column);
};

export async function createQuote(input: CreateQuoteInput, createdBy: number): Promise<Quote> {
  try {
    const id = await inTransaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO quotes (customer_id, account_id, service_type, title, notes, valid_until,
           created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          input.customerId ?? null,
          input.accountId ?? null,
          input.serviceType,
          input.title,
          input.notes ?? null,
          input.validUntil ?? null,
          createdBy,
        ],
      );
      const quoteId = Number(rows[0]!.id);
      await writeLines(client, quoteId, input.lines);
      return quoteId;
    });
    return (await getQuote(id))!;
  } catch (err) {
    if (isForeignKey(err, 'customer')) throw new QuoteReferenceError('customerId');
    if (isForeignKey(err, 'account')) throw new QuoteReferenceError('accountId');
    throw err;
  }
}

/** Locks the quote row and checks its status allows the change. Null if there's no quote. */
async function lockQuote(
  client: PoolClient,
  id: number,
  allowed: QuoteStatus[],
  message: string,
): Promise<{ status: QuoteStatus; customer_id: string | null; account_id: string | null } | null> {
  const { rows } = await client.query<{
    status: QuoteStatus;
    customer_id: string | null;
    account_id: string | null;
  }>('SELECT status, customer_id, account_id FROM quotes WHERE id = $1 FOR UPDATE', [id]);
  const row = rows[0];
  if (!row) return null;
  if (!allowed.includes(row.status)) throw new QuoteStateError(message);
  return row;
}

/** Edits a draft or sent quote. Returns null if there's no such quote. */
export async function updateQuote(id: number, input: UpdateQuoteInput): Promise<Quote | null> {
  const found = await inTransaction(async (client) => {
    if (!(await lockQuote(client, id, ['draft', 'sent'], 'Accepted or declined quotes are final.')))
      return false;
    const columns = {
      serviceType: 'service_type',
      title: 'title',
      notes: 'notes',
      validUntil: 'valid_until',
    } as const;
    const set = (Object.keys(columns) as (keyof typeof columns)[]).filter(
      (k) => input[k] !== undefined,
    );
    await client.query(
      `UPDATE quotes SET ${[...set.map((k, i) => `${columns[k]} = $${i + 2}`), 'updated_at = now()'].join(', ')}
        WHERE id = $1`,
      [id, ...set.map((k) => input[k] ?? null)],
    );
    if (input.lines) await writeLines(client, id, input.lines);
    return true;
  });
  return found ? getQuote(id) : null;
}

/**
 * Marks a draft as sent to the customer. A lead who's sent a quote is now an opportunity:
 * that's what the stage means.
 */
export async function sendQuote(id: number): Promise<Quote | null> {
  const found = await inTransaction(async (client) => {
    const row = await lockQuote(client, id, ['draft'], 'This quote was already sent.');
    if (!row) return false;
    await client.query(
      `UPDATE quotes SET status = 'sent', sent_at = now(), updated_at = now() WHERE id = $1`,
      [id],
    );
    if (row.customer_id) {
      await client.query(
        `UPDATE customers SET status = 'opportunity', lost_at = NULL, updated_at = now()
          WHERE id = $1 AND status IN ('lead', 'lost')`,
        [row.customer_id],
      );
    }
    return true;
  });
  return found ? getQuote(id) : null;
}

/**
 * The customer said yes. From the office, an account's quote can book the visit at the
 * same time (`schedule`); from the portal, the office gets a request to book it instead.
 */
export async function acceptQuote(
  id: number,
  by: { userId: number; via: 'office' | 'portal' },
  schedule?: { scheduledAt: string; assignedTo?: number | null },
): Promise<{ quote: Quote; job: Job | null } | null> {
  const quote = await getQuote(id);
  if (!quote) return null;
  if (schedule && quote.accountId === null)
    throw new QuoteStateError('Convert the lead to an account before booking the visit.');
  // Check the technician first, so a bad pick can't leave the quote accepted with no visit.
  if (schedule?.assignedTo != null) {
    const { rowCount } = await pool.query(
      `SELECT 1 FROM users WHERE id = $1 AND role = 'technician' AND deactivated_at IS NULL`,
      [schedule.assignedTo],
    );
    if (!rowCount) throw new QuoteReferenceError('assignedTo');
  }
  const allowed: QuoteStatus[] = by.via === 'portal' ? ['sent'] : ['draft', 'sent'];
  await inTransaction(async (client) => {
    await lockQuote(client, id, allowed, 'This quote was already decided.');
    await client.query(
      `UPDATE quotes SET status = 'accepted', decided_at = now(), updated_at = now()
        WHERE id = $1`,
      [id],
    );
    if (by.via === 'portal') {
      await client.query(
        `INSERT INTO service_requests (account_id, requested_by, service_type, details, quote_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          quote.accountId,
          by.userId,
          quote.serviceType,
          `Accepted quote ${quote.number}: ${quote.title}. Please book the visit.`,
          id,
        ],
      );
    }
  });
  let job: Job | null = null;
  if (schedule) {
    job = await createJob(
      {
        accountId: quote.accountId!,
        serviceType: quote.serviceType,
        scheduledAt: schedule.scheduledAt,
        assignedTo: schedule.assignedTo ?? null,
        status: 'scheduled',
        notes: `From quote ${quote.number}: ${quote.title}`,
      },
      by.userId,
    );
    await pool.query('UPDATE quotes SET job_id = $2 WHERE id = $1', [id, job.id]);
  }
  return { quote: (await getQuote(id))!, job };
}

export async function declineQuote(id: number, via: 'office' | 'portal'): Promise<Quote | null> {
  const allowed: QuoteStatus[] = via === 'portal' ? ['sent'] : ['draft', 'sent'];
  const found = await inTransaction(async (client) => {
    if (!(await lockQuote(client, id, allowed, 'This quote was already decided.'))) return false;
    await client.query(
      `UPDATE quotes SET status = 'declined', decided_at = now(), updated_at = now()
        WHERE id = $1`,
      [id],
    );
    return true;
  });
  return found ? getQuote(id) : null;
}

/** Deletes a quote that never turned into work. Accepted quotes stay, as a record. */
export async function deleteQuote(id: number): Promise<boolean> {
  return inTransaction(async (client) => {
    if (
      !(await lockQuote(
        client,
        id,
        ['draft', 'sent', 'declined'],
        'Accepted quotes can’t be deleted.',
      ))
    )
      return false;
    await client.query('DELETE FROM quotes WHERE id = $1', [id]);
    return true;
  });
}

const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** The quote as a plain-text email body. */
function quoteEmail(quote: Quote, appUrl: string): string {
  const width = Math.max(...quote.lines.map((l) => l.description.length), 10);
  const lines = quote.lines.map((l) => {
    const qty = l.quantity === 1 ? '' : ` × ${l.quantity}`;
    return `  ${(l.description + qty).padEnd(width + 6)} ${usd(l.amountCents)}`;
  });
  return [
    `Here's your quote from Lyra: ${quote.title} (${quote.number}).`,
    '',
    ...lines,
    `  ${'Total'.padEnd(width + 6)} ${usd(quote.totalCents)}`,
    '',
    ...(quote.validUntil ? [`This quote is good until ${quote.validUntil}.`, ''] : []),
    ...(quote.notes ? [quote.notes, ''] : []),
    quote.accountId !== null
      ? `To accept or decline, sign in at ${appUrl}/portal.`
      : 'To go ahead, just reply to this email or give us a call.',
  ].join('\n');
}

/**
 * Emails a draft or sent quote to the lead, or to every contact on the account with an
 * email address, and marks a draft as sent. Returns null if there's no such quote.
 */
export async function emailQuote(
  id: number,
  appUrl: string,
  send: (mail: { to: string; subject: string; text: string }) => Promise<void>,
): Promise<{ quote: Quote; sentTo: string[] } | null> {
  const quote = await getQuote(id);
  if (!quote) return null;
  if (quote.status !== 'draft' && quote.status !== 'sent')
    throw new QuoteStateError('Only drafts and sent quotes can be emailed.');
  const { rows } = await pool.query<{ email: string }>(
    quote.accountId !== null
      ? `SELECT DISTINCT lower(email_address) AS email FROM contacts
          WHERE account_id = $1 AND email_address IS NOT NULL AND email_address <> ''`
      : `SELECT lower(email) AS email FROM customers WHERE id = $1 AND email IS NOT NULL`,
    [quote.accountId ?? quote.customerId],
  );
  const to = rows.map((r) => r.email);
  if (to.length === 0)
    throw new QuoteStateError(
      `${quote.recipientName} has no email address on file. Add one, or send it another way.`,
    );
  const text = quoteEmail(quote, appUrl);
  for (const address of to)
    await send({ to: address, subject: `Your quote: ${quote.title} (${quote.number})`, text });
  const sent = quote.status === 'draft' ? await sendQuote(id) : quote;
  return { quote: sent!, sentTo: to };
}
