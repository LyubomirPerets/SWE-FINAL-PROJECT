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

export interface LoginInput {
  email: string;
  password: string;
}

export interface SignupInput extends LoginInput {
  name: string;
}
