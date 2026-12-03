import { useState } from 'react';
import { resendVerification } from '../api/auth';
import { useAuth } from '../hooks/useAuth';

/** Asks a signed-in user who hasn't confirmed their email to do so, with a resend button. */
export function VerifyEmailBanner() {
  const auth = useAuth();
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  if (!auth.user || auth.user.emailVerified !== false) return null;

  async function resend() {
    setState('sending');
    try {
      await resendVerification();
      setState('sent');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="verify-banner" role="status">
      <p>
        <b>Confirm your email.</b> We sent a link to {auth.user.email}.{' '}
        {state === 'sent'
          ? 'A new link is on its way.'
          : state === 'failed'
            ? 'We couldn’t send a new link. Try again in a few minutes.'
            : 'Can’t find it?'}
      </p>
      {state !== 'sent' && (
        <button className="btn" disabled={state === 'sending'} onClick={resend}>
          {state === 'sending' ? 'Sending…' : 'Send a new link'}
        </button>
      )}
    </div>
  );
}
