import { useId } from 'react';
import { NavLink } from 'react-router';
import { useDisclosure } from '../hooks/useDisclosure';

const LINKS = [
  { to: '/services', label: 'Services' },
  { to: '/team', label: 'Team' },
  { to: '/billing', label: 'Billing' },
];

/**
 * The manager's rarely-visited pages (catalog, people, subscription) behind one button, so the
 * main nav holds only the daily work.
 */
export function SettingsMenu() {
  const { open, setOpen, root, button, pathname } = useDisclosure();
  const listId = useId();
  const current = LINKS.some((l) => pathname.startsWith(l.to));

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
