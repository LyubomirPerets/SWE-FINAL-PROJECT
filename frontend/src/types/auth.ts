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
