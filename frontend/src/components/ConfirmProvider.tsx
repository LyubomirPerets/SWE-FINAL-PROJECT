import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConfirmContext, type ConfirmFn, type ConfirmOptions } from './confirmContext';

interface Pending extends ConfirmOptions {
  message: string;
  resolve: (ok: boolean) => void;
}

/**
 * An in-page confirmation dialog. Replaces window.confirm, which some browsers and
 * embedded views block (it silently returns false, so nothing ever gets deleted).
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  const confirm = useCallback<ConfirmFn>(
    (message, options = {}) =>
      new Promise<boolean>((resolve) => {
        setPending((current) => {
          current?.resolve(false);
          return { message, ...options, resolve };
        });
      }),
    [],
  );

  useEffect(() => {
    const el = dialog.current;
    if (pending && el && !el.open) el.showModal();
  }, [pending]);

  function finish(ok: boolean) {
    pending?.resolve(ok);
    setPending(null);
    if (dialog.current?.open) dialog.current.close();
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <dialog
        ref={dialog}
        className="confirm-dialog"
        aria-labelledby="confirm-message"
        // Escape key and backdrop "cancel" both count as No.
        onCancel={(e) => {
          e.preventDefault();
          finish(false);
        }}
        onClick={(e) => {
          if (e.target === dialog.current) finish(false);
        }}
      >
        {pending && (
          <form
            method="dialog"
            onSubmit={(e) => {
              e.preventDefault();
              finish(true);
            }}
          >
            <p id="confirm-message">{pending.message}</p>
            <div className="form-actions">
              <span className="spacer" />
              <button type="button" className="btn" onClick={() => finish(false)}>
                Cancel
              </button>
              <button
                type="submit"
                className={`btn ${pending.danger ? 'btn-danger-solid' : 'btn-primary'}`}
                autoFocus
              >
                {pending.confirmLabel ?? 'Confirm'}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </ConfirmContext.Provider>
  );
}
