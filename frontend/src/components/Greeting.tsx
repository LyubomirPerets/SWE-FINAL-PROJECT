import { useEffect, useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { getFirstName, getGreeting, hasGreeted, markGreeted } from '../lib/greeting';
import './Greeting.css';

/**
 * A time-of-day greeting at the top of every signed-in page, above the page title.
 * It fades in the first time it shows in a sign-in session and is static after that.
 */
export function Greeting() {
  const auth = useAuth();
  // Worked out once per mount; it doesn't change while the page stays open.
  const [greeting] = useState(() => getGreeting(new Date()));
  const [animate] = useState(() => !hasGreeted());
  useEffect(markGreeted, []);
  const firstName = getFirstName(auth.user?.name);
  return (
    <p className={animate ? 'app-greeting app-greeting-fade' : 'app-greeting'}>
      <span>{firstName ? `${greeting}, ${firstName}` : greeting}</span>
    </p>
  );
}
