import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, type FieldErrors } from '../api/client';

import type { FieldDef } from '../lib/forms';

/**
 * A create/edit form with the same look and error handling as the customer form:
 * required fields are checked locally, then field errors from the API are shown inline.
 */
export function EntityForm<V extends Record<keyof V, string | boolean>>({
  idPrefix,
  title,
  fields,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  extraActions,
  disabled = false,
}: {
  idPrefix: string;
  title: string;
  fields: FieldDef[];
  initial: V;
  submitLabel: string;
  onSubmit: (values: V) => Promise<void>;
  onCancel: () => void;
  extraActions?: ReactNode;
  disabled?: boolean;
}) {
  const [values, setValues] = useState<V>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const titleId = `${idPrefix}-title`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting.current || disabled) return;
    const local: FieldErrors = {};
    for (const f of fields) {
      const v = values[f.key as keyof V];
      if (f.required && (typeof v !== 'string' || !v.trim()))
        local[f.key] = [`${f.label} is required`];
    }
    setErrors(local);
    setFormError('');
    if (Object.keys(local).length > 0) return;

    submitting.current = true;
    setPending(true);
    try {
      await onSubmit(values);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.details);
        setFormError(err.message);
      } else {
        setFormError('We couldn’t save this. Check your connection and try again.');
      }
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  function input(f: FieldDef) {
    const id = `${idPrefix}-${f.key}`;
    const a11y = {
      id,
      'aria-invalid': Boolean(errors[f.key]),
      'aria-describedby': errors[f.key] ? `${id}-error` : undefined,
    };
    const value = values[f.key as keyof V];
    const onChange = (e: { target: { value: string; checked?: boolean } }) =>
      setValues((v) => ({
        ...v,
        [f.key]: f.type === 'checkbox' ? Boolean(e.target.checked) : e.target.value,
      }));
    if (f.type === 'checkbox') {
      return <input type="checkbox" checked={value === true} onChange={onChange} {...a11y} />;
    }
    if (f.type === 'textarea') {
      return <textarea rows={3} value={String(value)} onChange={onChange} {...a11y} />;
    }
    if (f.type === 'select') {
      return (
        <select value={String(value)} onChange={onChange} {...a11y}>
          {Object.entries(f.options ?? {}).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        type={f.type ?? 'text'}
        step={f.step}
        inputMode={f.type === 'number' ? 'decimal' : undefined}
        value={String(value)}
        onChange={onChange}
        autoFocus={f === fields[0]}
        {...a11y}
      />
    );
  }

  return (
    <form className="customer-form" onSubmit={submit} noValidate aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      <fieldset disabled={pending || disabled}>
        <div className="form-grid">
          {fields.map((f) => (
            <div
              key={f.key}
              className={`form-field${f.wide ? ' span2' : ''}${f.type === 'checkbox' ? ' form-check' : ''}`}
            >
              <label htmlFor={`${idPrefix}-${f.key}`}>{f.label}</label>
              {input(f)}
              {errors[f.key] && (
                <p className="field-error" id={`${idPrefix}-${f.key}-error`}>
                  {errors[f.key]![0]}
                </p>
              )}
            </div>
          ))}
        </div>
        {formError && (
          <p className="auth-error" role="alert">
            {formError}
          </p>
        )}
        <div className="form-actions">
          {extraActions}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            {pending ? 'Saving…' : submitLabel}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
