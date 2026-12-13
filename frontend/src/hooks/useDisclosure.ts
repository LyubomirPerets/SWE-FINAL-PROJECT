import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

/**
 * Open/closed state for a button that shows a panel of plain links and controls (not an ARIA
 * menu, so Tab, Enter and Escape behave as everywhere else). It closes on a route change, on
 * Escape (focus goes back to the button), on a click outside, and on tabbing out of it.
 */
export function useDisclosure() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();

  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const focusOut = (e: FocusEvent) => {
      if (e.relatedTarget && !root.current?.contains(e.relatedTarget as Node)) setOpen(false);
    };
    const el = root.current;
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    el?.addEventListener('focusout', focusOut);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      el?.removeEventListener('focusout', focusOut);
    };
  }, [open]);

  return { open, setOpen, root, button, pathname };
}
