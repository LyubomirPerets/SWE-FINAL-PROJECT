import { requestJson } from './client';
import type { Company, LoginInput, SignupInput, User } from '../types/auth';

export function login(input: LoginInput) {
  return requestJson<{ user: User }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
    auth: 'optional',
  });
}

export function signup(input: SignupInput) {
  return requestJson<{ user: User }>('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(input),
    auth: 'optional',
  });
}

export function getCurrentUser(signal?: AbortSignal) {
  return requestJson<{ user: User; company: Company | null }>('/api/auth/me', {
    signal,
    cache: 'no-store',
    auth: 'optional',
  });
}

export function logout() {
  return requestJson<void>('/api/auth/logout', { method: 'POST', auth: 'optional' });
}

/** Uses the token from the confirmation email. Works signed in or not. */
export function verifyEmail(token: string) {
  return requestJson<{ user: User }>('/api/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify({ token }),
    auth: 'optional',
  });
}

export function resendVerification() {
  return requestJson<void>('/api/auth/resend-verification', { method: 'POST' });
}

/** Always succeeds, whether or not the email has an account. */
export function forgotPassword(email: string) {
  return requestJson<{ message: string }>('/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
    auth: 'optional',
  });
}

export function resetPassword(token: string, password: string) {
  return requestJson<void>('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
    auth: 'optional',
  });
}
