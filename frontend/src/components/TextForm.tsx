import { useState } from 'react';
import { ApiError } from '../api/client';

/** A short text message to one person, sent through the server (Twilio). */
export function TextForm({
  name,
  phone,
  send,
  onDone,
  onCancel,
}: {
  name: string;
  phone: string;
  send: (body: string) => Promise<unknown>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <form
      className="customer-form text-form"
      aria-label={`Text ${name}`}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!body.trim()) return setError('Write a message.');
        setBusy(true);
        setError('');
        try {
          await send(body.trim());
          onDone();
        } catch (err) {
          setError(err instanceof ApiError ? err.message : 'The text didn’t send. Try again.');
          setBusy(false);
        }
      }}
    >
      <h3>
        Text {name} <span className="muted">· {phone}</span>
      </h3>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <fieldset disabled={busy}>
        <label className="visually-hidden" htmlFor="text-body">
          Message
        </label>
        <textarea
          id="text-body"
          rows={3}
          maxLength={600}
          value={body}
          autoFocus
          onChange={(e) => setBody(e.target.value)}
        />
        <div className="form-actions">
          <small className="muted">{body.length}/600</small>
          <span className="spacer" />
          <button className="btn" type="button" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit">
            {busy ? 'Sending…' : 'Send text'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
