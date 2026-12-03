import { pool } from '../../db/pool.js';
import { isUniqueViolation } from '../../lib/http.js';
import type { TradeKey } from '../../lib/trades.js';

export interface Invoice {
  id: number;
  jobId: number;
  accountId: number;
  accountName: string;
  serviceType: TradeKey;
  jobScheduledAt: string;
  amountCents: number;
  description: string;
  status: 'open' | 'paid' | 'void';
  paidAt: string | null;
  createdAt: string;
}

interface InvoiceRow {
  id: string;
  job_id: string;
  account_id: string;
  account_name: string;
  service_type: TradeKey;
  scheduled_at: Date;
  amount_cents: number;
  description: string;
  status: Invoice['status'];
  stripe_session_id: string | null;
  paid_at: Date | null;
  created_at: Date;
}

const SELECT = `SELECT i.id, i.job_id, j.account_id, a.name AS account_name, j.service_type,
  j.scheduled_at, i.amount_cents, i.description, i.status, i.stripe_session_id, i.paid_at,
  i.created_at
  FROM invoices i
  JOIN jobs j ON j.id = i.job_id
  JOIN accounts a ON a.id = j.account_id`;

function toInvoice(row: InvoiceRow): Invoice {
  return {
    id: Number(row.id),
    jobId: Number(row.job_id),
    accountId: Number(row.account_id),
    accountName: row.account_name,
    serviceType: row.service_type,
    jobScheduledAt: row.scheduled_at.toISOString(),
    amountCents: row.amount_cents,
    description: row.description,
    status: row.status,
    paidAt: row.paid_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export class InvoiceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function getInvoice(
  id: number,
): Promise<(Invoice & { sessionId: string | null }) | null> {
  const { rows } = await pool.query<InvoiceRow>(`${SELECT} WHERE i.id = $1`, [id]);
  return rows[0] ? { ...toInvoice(rows[0]), sessionId: rows[0].stripe_session_id } : null;
}

export async function listInvoices(): Promise<Invoice[]> {
  const { rows } = await pool.query<InvoiceRow>(`${SELECT} ORDER BY i.created_at DESC, i.id DESC`);
  return rows.map(toInvoice);
}

/** A customer's invoices (void ones left out), newest first. */
export async function listInvoicesForAccounts(accountIds: number[]): Promise<Invoice[]> {
  const { rows } = await pool.query<InvoiceRow>(
    `${SELECT} WHERE j.account_id = ANY($1) AND i.status <> 'void'
     ORDER BY i.created_at DESC, i.id DESC`,
    [accountIds],
  );
  return rows.map(toInvoice);
}

export async function createInvoice(input: {
  jobId: number;
  amountCents: number;
  description: string;
  createdBy: number;
}): Promise<Invoice> {
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO invoices (job_id, amount_cents, description, created_by)
       SELECT id, $2, $3, $4 FROM jobs WHERE id = $1
       RETURNING id`,
      [input.jobId, input.amountCents, input.description, input.createdBy],
    );
    if (!rows[0]) throw new InvoiceError('Job not found', 404);
    return (await getInvoice(Number(rows[0].id)))!;
  } catch (err) {
    if (isUniqueViolation(err)) throw new InvoiceError('This job already has an invoice', 409);
    throw err;
  }
}

/** Cancels an unpaid invoice. The job can then get a corrected one. */
export async function voidInvoice(id: number): Promise<Invoice | null> {
  const { rowCount } = await pool.query(
    `UPDATE invoices SET status = 'void', updated_at = now() WHERE id = $1 AND status = 'open'`,
    [id],
  );
  const invoice = await getInvoice(id);
  if (invoice && !rowCount)
    throw new InvoiceError(`This invoice is already ${invoice.status}`, 409);
  return invoice;
}

export async function rememberSession(invoiceId: number, sessionId: string): Promise<void> {
  await pool.query(`UPDATE invoices SET stripe_session_id = $2, updated_at = now() WHERE id = $1`, [
    invoiceId,
    sessionId,
  ]);
}

/** Marks an invoice paid. Safe to call twice (webhook and return page both may). */
export async function markPaid(
  invoiceId: number,
  sessionId: string,
  paymentId: string | null,
): Promise<void> {
  await pool.query(
    `UPDATE invoices
        SET status = 'paid', paid_at = now(), stripe_session_id = $2, stripe_payment_id = $3,
            updated_at = now()
      WHERE id = $1 AND status = 'open'`,
    [invoiceId, sessionId, paymentId],
  );
}
