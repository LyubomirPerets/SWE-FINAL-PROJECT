import { requestJson } from './client';
import type { Company, User } from '../types/auth';

export type PlanId = 'starter' | 'team' | 'business';

export interface Plan {
  id: PlanId;
  name: string;
  monthlyCents: number;
  /** Team members included; null: no limit. */
  seats: number | null;
  blurb: string;
}

export function getPlans() {
  return requestJson<{ plans: Plan[]; features: string[]; trialDays: number }>(
    '/api/billing/plans',
    { auth: 'optional' },
  );
}

/** Starts Stripe Checkout; resolves to the page to send the browser to. */
export function startCheckout(plan: PlanId, companyName: string) {
  return requestJson<{ url: string }>('/api/billing/checkout', {
    method: 'POST',
    body: JSON.stringify({ plan, companyName }),
  });
}

/** Back from Stripe: sets up the workspace if it isn't already. */
export function confirmCheckout(sessionId: string) {
  return requestJson<{ user: User; companyId: number }>('/api/billing/confirm', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });
}

export function getBilling() {
  return requestJson<{ company: Company }>('/api/billing');
}

export function cancelSubscription() {
  return requestJson<{ company: Company }>('/api/billing/cancel', { method: 'POST' });
}

export function resumeSubscription() {
  return requestJson<{ company: Company }>('/api/billing/resume', { method: 'POST' });
}
