export type Greeting = 'Good morning' | 'Good afternoon' | 'Good evening';

/** By the device's local time: morning from 4 AM, afternoon from noon, evening from 5 PM. */
export function getGreeting(date: Date): Greeting {
  const hour = date.getHours();
  if (hour >= 4 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/** The first word of a name, or '' when there isn't one. */
export function getFirstName(name: string | null | undefined): string {
  return name?.trim().split(/\s+/)[0] ?? '';
}

// The fade-in plays once per sign-in session in this tab; logging out resets it.
const GREETED_KEY = 'lyra-greeted';

export function hasGreeted(): boolean {
  try {
    return sessionStorage.getItem(GREETED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markGreeted(): void {
  try {
    sessionStorage.setItem(GREETED_KEY, '1');
  } catch {
    // Storage blocked: the greeting just fades in again next time.
  }
}

export function resetGreeted(): void {
  try {
    sessionStorage.removeItem(GREETED_KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
}
