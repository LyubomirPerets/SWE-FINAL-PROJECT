import { currentCompanyId, pool, runAsSystem } from '../../db/pool.js';
import type { CheckoutSession, Subscription } from '../../lib/stripe.js';
import { PLANS, seatLimit, type PlanId } from './plans.js';

/** Marks our subscription Checkout sessions apart from invoice payments. */
export const CHECKOUT_KIND = 'lyra_subscription';

export interface Company {
  id: number;
  name: string;
  plan: 'demo' | PlanId;
  status: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Active staff, and how many the plan allows (null: no limit). */
  seatsUsed: number;
  seatLimit: number | null;
}

interface CompanyRow {
  id: string;
  name: string;
  plan: Company['plan'];
  subscription_status: string;
  stripe_subscription_id: string | null;
  trial_ends_at: Date | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
  seats_used: string;
}

const SELECT = `SELECT c.*,
  (SELECT count(*) FROM users u
    WHERE u.company_id = c.id AND u.role <> 'customer' AND u.deactivated_at IS NULL) AS seats_used
  FROM companies c`;

function toCompany(row: CompanyRow): Company {
  return {
    id: Number(row.id),
    name: row.name,
    plan: row.plan,
    status: row.subscription_status,
    trialEndsAt: row.trial_ends_at?.toISOString() ?? null,
    currentPeriodEnd: row.current_period_end?.toISOString() ?? null,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    seatsUsed: Number(row.seats_used),
    seatLimit: seatLimit(row.plan),
  };
}

async function companyRow(): Promise<CompanyRow | null> {
  const id = currentCompanyId();
  if (id === undefined) return null;
  const { rows } = await pool.query<CompanyRow>(`${SELECT} WHERE c.id = $1`, [id]);
  return rows[0] ?? null;
}

/** The signed-in user's company. */
export async function currentCompany(): Promise<Company | null> {
  const row = await companyRow();
  return row ? toCompany(row) : null;
}

export async function currentSubscriptionId(): Promise<string | null> {
  return (await companyRow())?.stripe_subscription_id ?? null;
}

/** Why the plan has no room for another team member, or null if it has. */
export async function seatProblem(): Promise<string | null> {
  const company = await currentCompany();
  if (!company || company.seatLimit === null || company.seatsUsed < company.seatLimit) return null;
  const plan = PLANS[company.plan as PlanId];
  return (
    `${plan.name} includes ${company.seatLimit} team members, and you have ` +
    `${company.seatsUsed}. Remove someone, or move to a bigger plan.`
  );
}

const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

function periodEnd(sub: Subscription): Date | null {
  return toDate(sub.current_period_end ?? sub.items?.data[0]?.current_period_end);
}

export class ProvisionError extends Error {}

/**
 * Turns a finished subscription Checkout into a workspace: a new company on the chosen
 * plan, with the buyer as its manager. Both the return page and Stripe's webhook call
 * this for the same session, so it's done once and returns the same company after that.
 */
export function provisionWorkspace(session: CheckoutSession): Promise<number> {
  return runAsSystem(async () => {
    const userId = Number(session.metadata.user_id);
    const plan = session.metadata.plan as PlanId;
    const name = session.metadata.company_name?.trim();
    const sub = typeof session.subscription === 'object' ? session.subscription : null;
    if (session.metadata.kind !== CHECKOUT_KIND || !userId || !(plan in PLANS) || !name || !sub) {
      throw new ProvisionError('This isn’t a Lyra subscription checkout.');
    }
    if (session.status !== 'complete') {
      throw new ProvisionError('Checkout isn’t finished yet.');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Lock the buyer first: the webhook and the return page may arrive together.
      const user = await client.query<{ role: string; company_id: string }>(
        'SELECT role, company_id FROM users WHERE id = $1 FOR UPDATE',
        [userId],
      );
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM companies WHERE stripe_checkout_session_id = $1',
        [session.id],
      );
      if (existing.rows[0]) {
        await client.query('COMMIT');
        return Number(existing.rows[0].id);
      }
      if (!user.rows[0]) throw new ProvisionError('The account that started checkout is gone.');
      if (user.rows[0].role !== 'customer') {
        throw new ProvisionError('This account already runs a Lyra workspace.');
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO companies (name, plan, subscription_status, stripe_customer_id,
           stripe_subscription_id, stripe_checkout_session_id, trial_ends_at,
           current_period_end, cancel_at_period_end)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          name,
          plan,
          sub.status,
          sub.customer ?? session.customer ?? null,
          sub.id,
          session.id,
          toDate(sub.trial_end),
          periodEnd(sub),
          sub.cancel_at_period_end,
        ],
      );
      const companyId = Number(rows[0]!.id);
      await client.query(
        `UPDATE users SET company_id = $2, role = 'manager', updated_at = now() WHERE id = $1`,
        [userId, companyId],
      );
      await client.query('COMMIT');
      return companyId;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });
}

/** Copies a subscription's state from Stripe (a webhook, or a change made here). */
export function syncSubscription(sub: Subscription): Promise<void> {
  return runAsSystem(async () => {
    await pool.query(
      `UPDATE companies SET subscription_status = $2, trial_ends_at = $3,
              current_period_end = $4, cancel_at_period_end = $5, updated_at = now()
        WHERE stripe_subscription_id = $1`,
      [sub.id, sub.status, toDate(sub.trial_end), periodEnd(sub), sub.cancel_at_period_end],
    );
  });
}
