import type { Role } from '../types/auth';

// Only destinations implemented by this application.
const RETURNABLE = ['/dashboard', '/jobs', '/portal', '/try'];

/** Where to go after signing in: each role's home page. */
export function homeFor(role: Role): string {
  if (role === 'customer') return '/portal';
  return role === 'technician' ? '/jobs' : '/dashboard';
}

/** The page to return to after signing in (?next=), or null to go to the user's home page. */
export function getReturnTo(search: string): string | null {
  const next = new URLSearchParams(search).get('next');
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) {
    return null;
  }
  const url = new URL(next, 'https://lyra.invalid');
  return url.origin === 'https://lyra.invalid' && RETURNABLE.includes(url.pathname)
    ? url.pathname + url.search + url.hash
    : null;
}
