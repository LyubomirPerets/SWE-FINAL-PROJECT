import { useContext } from 'react';
import { ConfirmContext } from '../components/confirmContext';

/** Asks the user to confirm with an in-page dialog. Use instead of window.confirm. */
export function useConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error('useConfirm must be used within ConfirmProvider');
  return confirm;
}
