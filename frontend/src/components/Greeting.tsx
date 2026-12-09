import { useState } from 'react';
import { useAuth } from '../hooks/useAuth';
import { getFirstName, getGreeting } from '../lib/greeting';
import './Greeting.css';

/** A time-of-day greeting above every signed-in page. `animate` fades it in (the Leads page). */
export function Greeting({ animate = false }: { animate?: boolean }) {
  const auth = useAuth();
  // Worked out once per mount; it doesn't change while the page stays open.
  const [greeting] = useState(() => getGreeting(new Date()));
  const firstName = getFirstName(auth.user?.name);
  return (
    <p className={animate ? 'app-greeting app-greeting-fade' : 'app-greeting'}>
      <span>{firstName ? `${greeting}, ${firstName}` : greeting}</span>
    </p>
  );
}
