import { useEffect, useId, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router';

const LINKS = [
  { to: '/services', label: 'Services' },
  { to: '/team', label: 'Team' },
  { to: '/billing', label: 'Billing' },
];

/**
 * The manager's rarely-visited pages (catalog, people, subscription) behind one button, so the
 * main nav holds only the daily work. A disclosure of plain links rather than an ARIA menu:
 * Tab, Enter and Escape behave as they do everywhere else.
 */
export function SettingsMenu() {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = LINKS.some((l) => pathname.startsWith(l.to));

  // Close after following a link.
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
    // Tabbing past the last link closes it too.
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

  return (
    <div className="settings-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className={current ? 'is-current' : undefined}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
      >
        Settings <span aria-hidden="true">▾</span>
      </button>
      <ul id={listId} hidden={!open}>
        {LINKS.map((l) => (
          <li key={l.to}>
            <NavLink to={l.to}>{l.label}</NavLink>
          </li>
        ))}
      </ul>
    </div>
  );
}
