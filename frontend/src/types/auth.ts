export type Role = 'manager' | 'associate' | 'technician' | 'customer';
export type AssignableRole = Exclude<Role, 'manager'>;

export interface User {
  id: number;
  name: string;
  email: string;
  role: Role;
  /** Whether they've confirmed their email. Customers must, to see their accounts. */
  emailVerified: boolean;
  createdAt: string;
}

/** The workspace the signed-in user belongs to. */
export interface Company {
  id: number;
  name: string;
  /** 'demo' for the demo business; otherwise the Lyra plan it pays for. */
  plan: 'demo' | 'starter' | 'team' | 'business';
  /** Stripe's subscription status: trialing, active, past_due, canceled, … */
  status: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  seatsUsed: number;
  seatLimit: number | null;
}

/** Subscription states in which a workspace can be used. */
export const usableCompany = (company: Company | null | undefined) =>
  !company || ['active', 'trialing', 'past_due'].includes(company.status);

/** A row on the Team page. */
export interface TeamMember extends User {
  /** When they were removed from the team; null while active. */
  deactivatedAt: string | null;
  /** Removed and with no work in the CRM, so they can be deleted for good. */
  deletable?: boolean;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface SignupInput extends LoginInput {
  name: string;
}
