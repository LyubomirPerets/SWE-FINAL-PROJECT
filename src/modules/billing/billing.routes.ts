import { createHash } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { config } from '../../config.js';
import { runAsSystem } from '../../db/pool.js';
import { requireAuth, requireRoleEvenIfLapsed } from '../../middleware/auth.js';
import { wrap } from '../../lib/http.js';
import {
  StripeError,
  createSubscriptionCheckout,
  getSubscriptionCheckout,
  setCancelAtPeriodEnd,
  type Subscription,
} from '../../lib/stripe.js';
import { findById } from '../users/user.service.js';
import {
  CHECKOUT_KIND,
  ProvisionError,
  currentCompany,
  currentSubscriptionId,
  provisionWorkspace,
  syncSubscription,
} from './billing.service.js';
import { FEATURES, PLANS, PLAN_IDS, TRIAL_DAYS } from './plans.js';

export const billingRouter = Router();

const checkoutSchema = z.object({
  plan: z.enum(PLAN_IDS, { message: 'Pick a plan' }),
  companyName: z.string().trim().min(2, 'Enter your company’s name').max(80),
});
const confirmSchema = z.object({ sessionId: z.string().min(1).max(200) });

const stripeDown = (res: Response, err: unknown) => {
  if (!(err instanceof StripeError)) throw err;
  res.status(503).json({ error: err.message });
};

// GET /api/billing/plans: public, for the Try Lyra page.
billingRouter.get('/plans', (_req, res) => {
  res.json({ plans: PLAN_IDS.map((id) => PLANS[id]), features: FEATURES, trialDays: TRIAL_DAYS });
});

// POST /api/billing/checkout { plan, companyName } -> { url } of Stripe's subscription page.
// Anyone signed in who doesn't already work in a Lyra workspace can buy one.
billingRouter.post(
  '/checkout',
  requireAuth,
  wrap(async (req, res) => {
    const { plan, companyName } = checkoutSchema.parse(req.body);
    const user = await findById(req.session.userId!);
    if (!user) return void res.status(401).json({ error: 'Authentication required' });
    if (user.role !== 'customer') {
      return void res.status(409).json({ error: 'You already have a Lyra workspace.' });
    }
    const p = PLANS[plan];
    // Same choice within 10 minutes, same Checkout page: a double click doesn't make two.
    const choice = createHash('sha256').update(`${plan}|${companyName}`).digest('hex').slice(0, 16);
    try {
      const session = await createSubscriptionCheckout({
        planName: p.name,
        monthlyCents: p.monthlyCents,
        trialDays: TRIAL_DAYS,
        customerEmail: user.email,
        metadata: {
          kind: CHECKOUT_KIND,
          user_id: String(user.id),
          plan,
          company_name: companyName,
        },
        successUrl: `${config.APP_URL}/try/welcome?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${config.APP_URL}/try?plan=${plan}&canceled=1`,
        idempotencyKey: `lyra-${user.id}-${choice}-${Math.floor(Date.now() / 600_000)}`,
      });
      res.json({ url: session.url });
    } catch (err) {
      stripeDown(res, err);
    }
  }),
);

// POST /api/billing/confirm { sessionId }: back from Stripe, set up the workspace now
// instead of waiting for the webhook (or when there isn't one, locally).
billingRouter.post(
  '/confirm',
  requireAuth,
  wrap(async (req, res) => {
    const { sessionId } = confirmSchema.parse(req.body);
    try {
      const session = await getSubscriptionCheckout(sessionId);
      if (Number(session.metadata.user_id) !== req.session.userId) {
        return void res.status(404).json({ error: 'Checkout not found' });
      }
      const companyId = await provisionWorkspace(session);
      // The next request picks up the new company and role (tenantContext); this one
      // answers with them directly.
      req.session.companyId = companyId;
      req.session.role = 'manager';
      // This request still runs in the old company, where the user no longer is.
      const user = await runAsSystem(() => findById(req.session.userId!));
      res.json({ user, companyId });
    } catch (err) {
      if (err instanceof ProvisionError) return void res.status(409).json({ error: err.message });
      stripeDown(res, err);
    }
  }),
);

// ---- The workspace's own plan: managers only, and still open once it has lapsed ----
const manager = requireRoleEvenIfLapsed('manager');

billingRouter.get(
  '/',
  manager,
  wrap(async (_req, res) => {
    res.json({ company: await currentCompany() });
  }),
);

async function setCancel(res: Response, cancel: boolean) {
  const subscriptionId = await currentSubscriptionId();
  if (!subscriptionId) {
    return void res.status(409).json({ error: 'The demo workspace has no subscription.' });
  }
  try {
    await syncSubscription(await setCancelAtPeriodEnd(subscriptionId, cancel));
    res.json({ company: await currentCompany() });
  } catch (err) {
    stripeDown(res, err);
  }
}

// POST /api/billing/cancel: ends the subscription when the trial or paid month runs out.
billingRouter.post(
  '/cancel',
  manager,
  wrap((_req, res) => setCancel(res, true)),
);

// POST /api/billing/resume: takes a cancellation back before it happens.
billingRouter.post(
  '/resume',
  manager,
  wrap((_req, res) => setCancel(res, false)),
);

/**
 * Stripe webhook events about Lyra subscriptions. Returns false for events that aren't
 * ours, so the invoice handler can look at them.
 */
export async function handleBillingEvent(event: {
  type: string;
  data: { object: unknown };
}): Promise<boolean> {
  if (event.type.startsWith('customer.subscription.')) {
    await syncSubscription(event.data.object as Subscription);
    return true;
  }
  const session = event.data.object as { id?: string; metadata?: Record<string, string> };
  if (event.type === 'checkout.session.completed' && session.metadata?.kind === CHECKOUT_KIND) {
    try {
      await provisionWorkspace(await getSubscriptionCheckout(session.id!));
    } catch (err) {
      // Already a manager elsewhere, say: nothing to retry.
      if (!(err instanceof ProvisionError)) throw err;
      console.error('Lyra checkout not provisioned:', err.message);
    }
    return true;
  }
  return false;
}
