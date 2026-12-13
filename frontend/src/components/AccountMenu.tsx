import { useId } from 'react';
import { useDisclosure } from '../hooks/useDisclosure';
import type { User } from '../types/auth';
import { ThemeToggle } from './ThemeToggle';

const ROLE_LABELS = {
  manager: 'Manager',
  associate: 'Associate',
  technician: 'Technician',
  customer: 'Customer',
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]![0]!;
  const last = parts.length > 1 ? parts[parts.length - 1]![0]! : '';
  return (first + last).toUpperCase();
}

/** Who is signed in, behind their initials: name, email, role, the theme switch and Log out. */
export function AccountMenu({
  user,
  workspace,
  pending,
  onLogout,
}: {
  user: User;
  workspace: string | null;
  pending: boolean;
  onLogout: () => void;
}) {
  const { open, setOpen, root, button } = useDisclosure();
  const panelId = useId();
  return (
    <div className="account-menu" ref={root}>
      <button
        ref={button}
        type="button"
        className="account-initials"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Signed in as ${user.name}`}
        onClick={() => setOpen((o) => !o)}
      >
        {initials(user.name)}
      </button>
      <div id={panelId} className="account-panel" hidden={!open}>
        <p className="account-who">
          <strong>{user.name}</strong>
          <span>{user.email}</span>
          <span>
            {ROLE_LABELS[user.role]}
            {workspace && ` · ${workspace}`}
          </span>
        </p>
        <div className="account-row">
          <span>Theme</span>
          <ThemeToggle />
        </div>
        <button className="account-logout" type="button" disabled={pending} onClick={onLogout}>
          {pending ? 'Logging out…' : 'Log out'}
        </button>
      </div>
    </div>
  );
}
