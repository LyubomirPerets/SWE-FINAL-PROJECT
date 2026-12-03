// Pages reached from email links (and "Forgot your password?"). They work signed in or not.
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { forgotPassword, resetPassword, verifyEmail } from '../api/auth';
import { ApiError } from '../api/client';
import { AuthShell } from '../components/AuthShell';
import { useAuth } from '../hooks/useAuth';
import { homeFor } from '../lib/authNavigation';

const OFFLINE = 'Unable to connect. Check your connection and try again.';

export function ForgotPasswordPage() {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState('');
  const [error, setError] = useState('');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
    setPending(true);
    setError('');
    try {
      await forgotPassword(email);
      setSent(email);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : OFFLINE);
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthShell title="Reset your password">
      <title>Reset your password | Lyra</title>
      {sent ? (
        <>
          <p className="auth-notice" role="status">
            If {sent} has a Lyra account, we’ve sent it a link to choose a new password. The link
            works for 30 minutes.
          </p>
          <p className="auth-description">Didn’t get it? Check your spam folder, or try again.</p>
          <button className="auth-button" onClick={() => setSent('')}>
            Send another link
          </button>
        </>
      ) : (
        <form onSubmit={submit} className="auth-form" aria-busy={pending}>
          <p className="auth-description">
            Enter the email you signed up with, and we’ll send you a link to choose a new password.
          </p>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <fieldset disabled={pending}>
            <div className="auth-field">
              <label htmlFor="email">Email</label>
              <input id="email" name="email" type="email" autoComplete="username" required />
            </div>
            <button type="submit" className="auth-button">
              {pending ? 'Sending…' : 'Send reset link'}
            </button>
          </fieldset>
        </form>
      )}
      <p className="auth-switch">
        Remembered it? <Link to="/login">Log in</Link>
      </p>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [show, setShow] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const form = new FormData(e.currentTarget);
    const password = String(form.get('password') ?? '');
    setError('');
    setPasswordError('');
    if (password !== form.get('confirmPassword')) {
      setPasswordError('Passwords do not match.');
      return;
    }
    setPending(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.details.password) {
        setPasswordError(err.details.password.join(' '));
      } else {
        setError(err instanceof ApiError ? err.message : OFFLINE);
      }
    } finally {
      setPending(false);
    }
  }

  if (!token || done) {
    return (
      <AuthShell title={done ? 'Password changed' : 'This link is incomplete'}>
        <title>Reset your password | Lyra</title>
        <p className="auth-description">
          {done
            ? 'Your new password is set, and you’ve been signed out everywhere else. Log in with it now.'
            : 'Open the link from your email again, or ask for a new one.'}
        </p>
        <Link className="auth-button" to={done ? '/login' : '/forgot-password'}>
          {done ? 'Log in' : 'Get a new link'}
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password">
      <title>Choose a new password | Lyra</title>
      <form onSubmit={submit} className="auth-form" aria-busy={pending}>
        {error && (
          <p className="auth-error" role="alert">
            {error} <Link to="/forgot-password">Get a new link</Link>
          </p>
        )}
        <fieldset disabled={pending}>
          <div className="auth-field">
            <label htmlFor="password">New password</label>
            <input
              id="password"
              name="password"
              type={show ? 'text' : 'password'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              aria-invalid={Boolean(passwordError)}
              aria-describedby={`password-hint${passwordError ? ' password-error' : ''}`}
            />
            <p className="field-hint" id="password-hint">
              Use at least 12 characters. Passwords known from data breaches are refused.
            </p>
            {passwordError && (
              <p className="field-error" id="password-error">
                {passwordError}
              </p>
            )}
          </div>
          <div className="auth-field">
            <label htmlFor="confirmPassword">Confirm new password</label>
            <input
              id="confirmPassword"
              name="confirmPassword"
              type={show ? 'text' : 'password'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="new-password"
              required
              maxLength={128}
            />
          </div>
          <label className="password-toggle">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />{' '}
            Show passwords
          </label>
          <button type="submit" className="auth-button">
            {pending ? 'Saving…' : 'Set new password'}
          </button>
        </fieldset>
      </form>
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const auth = useAuth();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<'checking' | 'done' | 'failed'>(token ? 'checking' : 'failed');
  const [message, setMessage] = useState('This link is incomplete.');
  const started = useRef(false);
  const signedIn = auth.status === 'authenticated';
  const home = auth.user ? homeFor(auth.user.role) : '/login';
  // Pick up the confirmed email in this tab's session, if signed in here.
  const onVerified = useEffectEvent(() => {
    setState('done');
    if (auth.status === 'authenticated') auth.retrySession();
  });

  useEffect(() => {
    // Run once: the token is single-use, so a second request would always fail.
    if (!token || started.current) return;
    started.current = true;
    verifyEmail(token).then(
      () => onVerified(),
      (err: unknown) => {
        setMessage(err instanceof ApiError ? err.message : OFFLINE);
        setState('failed');
      },
    );
  }, [token]);

  return (
    <AuthShell
      title={
        state === 'checking'
          ? 'Confirming your email…'
          : state === 'done'
            ? 'Email confirmed'
            : 'We couldn’t confirm your email'
      }
    >
      <title>Confirm your email | Lyra</title>
      {state === 'checking' ? (
        <p className="auth-description" role="status">
          One moment.
        </p>
      ) : state === 'done' ? (
        <>
          <p className="auth-description">Thanks! Your email address is confirmed.</p>
          <Link className="auth-button" to={home}>
            {signedIn ? 'Continue' : 'Log in'}
          </Link>
        </>
      ) : (
        <>
          <p className="auth-error" role="alert">
            {message}
          </p>
          <p className="auth-description">
            {signedIn
              ? 'You can send yourself a new link from your Lyra page.'
              : 'Log in, and you can send yourself a new link.'}
          </p>
          <Link className="auth-button" to={home}>
            {signedIn ? 'Back to Lyra' : 'Log in'}
          </Link>
        </>
      )}
    </AuthShell>
  );
}
