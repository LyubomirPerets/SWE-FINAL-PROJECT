// What a signed-in customer sees: the accounts linked to their confirmed email, those
// accounts' visits and service requests, and any request they've sent as a new lead.
import { pool } from '../../db/pool.js';
import { stripeConfigured } from '../../lib/stripe.js';
import type { TradeKey } from '../../lib/trades.js';
import { listInvoicesForAccounts } from '../invoices/invoices.service.js';
import { listJobs } from '../jobs/jobs.service.js';
import { customerHistory } from '../metrics/metrics.service.js';
import { listQuotesForAccounts } from '../quotes/quotes.service.js';
import type { PublicUser } from '../users/user.service.js';
import { listRequestsForAccounts } from '../requests/requests.service.js';

export interface PortalAccount {
  id: number;
  name: string;
  isBusiness: boolean;
  address: string | null;
  services: string[];
}

/** A visit as the customer sees it: no internal notes. */
export interface PortalVisit {
  id: number;
  accountId: number;
  accountName: string;
  address: string | null;
  serviceType: TradeKey;
  scheduledAt: string;
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
  technicianName: string | null;
}

/** A request sent before they had an account: a lead the office is following up. */
export interface PortalLead {
  id: number;
  serviceType: TradeKey;
  createdAt: string;
}

/**
 * Accounts with a contact whose email is the customer's. Only once they've confirmed
 * that email: otherwise anyone could sign up with a client's address and see their visits.
 */
export async function accountsFor(user: PublicUser): Promise<PortalAccount[]> {
  if (!user.emailVerified) return [];
  const { rows } = await pool.query<{
    id: string;
    name: string;
    is_business: boolean;
    address: string | null;
    services: string[];
  }>(
    `SELECT a.id, a.name, a.is_business,
       NULLIF(concat_ws(', ', a.address_1, a.address_2, a.city,
                        NULLIF(concat_ws(' ', a.state, a.zipcode), '')), '') AS address,
       COALESCE((SELECT array_agg(s.name ORDER BY lower(s.name))
                   FROM account_services l JOIN services s ON s.id = l.service_id
                  WHERE l.account_id = a.id), '{}') AS services
     FROM accounts a
     WHERE EXISTS (SELECT 1 FROM contacts c
                    WHERE c.account_id = a.id AND lower(c.email_address) = lower($1))
     ORDER BY lower(a.name), a.id`,
    [user.email],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    isBusiness: r.is_business,
    address: r.address,
    services: r.services,
  }));
}

export async function visitsFor(accountIds: number[]): Promise<PortalVisit[]> {
  const lists = await Promise.all(accountIds.map((accountId) => listJobs({ accountId })));
  return lists
    .flat()
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt) || a.id - b.id)
    .map(
      ({
        id,
        accountId,
        accountName,
        address,
        serviceType,
        scheduledAt,
        status,
        technicianName,
      }) => ({
        id,
        accountId,
        accountName,
        address,
        serviceType,
        scheduledAt,
        status,
        technicianName,
      }),
    );
}

/** Open leads with the customer's email, i.e. requests sent before they had an account. */
export async function leadsFor(user: PublicUser): Promise<PortalLead[]> {
  if (!user.emailVerified) return [];
  const { rows } = await pool.query<{ id: string; service: TradeKey; created_at: Date }>(
    `SELECT id, service, created_at FROM customers
      WHERE lower(email) = lower($1) AND status IN ('lead', 'opportunity')
      ORDER BY created_at DESC, id DESC`,
    [user.email],
  );
  return rows.map((r) => ({
    id: Number(r.id),
    serviceType: r.service,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function portalSummary(user: PublicUser) {
  const accounts = await accountsFor(user);
  const ids = accounts.map((a) => a.id);
  const [visits, requests, leads, invoices, history, quotes] = await Promise.all([
    visitsFor(ids),
    listRequestsForAccounts(ids),
    accounts.length ? Promise.resolve([]) : leadsFor(user),
    listInvoicesForAccounts(ids),
    customerHistory(ids),
    listQuotesForAccounts(ids),
  ]);
  return {
    emailVerified: user.emailVerified,
    accounts,
    visits,
    requests,
    leads,
    invoices,
    /** Spend and visits across their accounts; null without an account. */
    history,
    /** Sent and decided quotes for their accounts (never drafts). */
    quotes: quotes.map(({ createdBy: _createdBy, leadStatus: _leadStatus, ...q }) => q),
    paymentsEnabled: stripeConfigured(),
  };
}

/** A request from a customer with no account yet becomes a lead in the sales pipeline. */
export async function createLeadFromPortal(
  user: PublicUser,
  input: {
    serviceType: TradeKey;
    preferredDate?: string;
    details: string;
    phone?: string | null;
    address?: string | null;
  },
): Promise<PortalLead> {
  const [first, ...rest] = user.name.trim().split(/\s+/);
  const notes = [
    `Requested in the customer portal: ${input.details}`,
    input.preferredDate ? `Preferred date: ${input.preferredDate}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const { rows } = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO customers (first_name, last_name, email, phone, address, service, status,
       preferred_contact, follow_up_date, notes)
     VALUES ($1, $2, $3, $4, $5, $6, 'lead', $7, CURRENT_DATE, $8)
     RETURNING id, created_at`,
    [
      first ?? user.name,
      rest.join(' ') || '-',
      user.email,
      input.phone ?? null,
      input.address ?? null,
      input.serviceType,
      input.phone ? 'call' : 'email',
      notes,
    ],
  );
  return {
    id: Number(rows[0]!.id),
    serviceType: input.serviceType,
    createdAt: rows[0]!.created_at.toISOString(),
  };
}
