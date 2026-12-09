import { createContext } from 'react';
import type { Company, LoginInput, SignupInput, User } from '../types/auth';

export type AuthState =
  | { status: 'loading'; user: null; company?: undefined }
  | { status: 'authenticated'; user: User; company?: Company | null }
  | { status: 'anonymous'; user: null; expired?: boolean; company?: undefined }
  | { status: 'error'; user: null; company?: undefined };

export type AuthContextValue = AuthState & {
  login: (input: LoginInput) => Promise<void>;
  signup: (input: SignupInput) => Promise<void>;
  logout: () => Promise<void>;
  retrySession: () => void;
  /** Reloads the user and their company, e.g. after buying a workspace. */
  refresh: () => Promise<void>;
};

export const AuthContext = createContext<AuthContextValue | null>(null);
