// What Lyra costs. Every plan is billed monthly in Stripe (test mode) after a free trial.
// Priced under the entry plans of the field-service CRMs our customers compare us with
// (Jobber, Housecall Pro, GorillaDesk, ServiceTitan); see the Try Lyra page.

export const PLAN_IDS = ['starter', 'team', 'business'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface Plan {
  id: PlanId;
  name: string;
  monthlyCents: number;
  /** Staff (managers, associates, technicians) who can use the workspace; null: no limit. */
  seats: number | null;
  blurb: string;
}

/** Every plan gets all of Lyra; plans differ only in how many people can use it. */
export const FEATURES = [
  'Leads, accounts, quotes and jobs',
  'Weekly schedule and repeating visits',
  'Invoices, plus email and text visit reminders',
  'Office and field roles for your team',
  'Insights: revenue, jobs and conversion charts',
  'CSV import and export, change history',
];

export const TRIAL_DAYS = 14;

export const PLANS: Record<PlanId, Plan> = {
  starter: {
    id: 'starter',
    name: 'Lyra Starter',
    monthlyCents: 1900,
    seats: 3,
    blurb: 'For an owner-operator and a helper or two.',
  },
  team: {
    id: 'team',
    name: 'Lyra Team',
    monthlyCents: 4900,
    seats: 10,
    blurb: 'For a shop with an office and a crew in the field.',
  },
  business: {
    id: 'business',
    name: 'Lyra Business',
    monthlyCents: 9900,
    seats: null,
    blurb: 'For growing companies with several crews.',
  },
};

/** The demo business isn't on a paid plan and has no seat limit. */
export function seatLimit(plan: string): number | null {
  return plan in PLANS ? PLANS[plan as PlanId].seats : null;
}
