import { createContext } from 'react';

export interface ConfirmOptions {
  /** Text on the confirm button. Defaults to "Confirm". */
  confirmLabel?: string;
  /** Style the confirm button as destructive. */
  danger?: boolean;
}

/** Resolves true if the user confirms, false if they cancel or press Escape. */
export type ConfirmFn = (message: string, options?: ConfirmOptions) => Promise<boolean>;

export const ConfirmContext = createContext<ConfirmFn | null>(null);
