import { useState } from 'react';
import { ApiError } from '../api/client';
import {
  deactivateUser,
  deleteUser,
  inviteUser,
  listUsers,
  reactivateUser,
  setUserRole,
  type InviteInput,
} from '../api/users';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { EntityForm } from '../components/EntityForm';
import { useAuth } from '../hooks/useAuth';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import type { FieldDef } from '../lib/forms';
import type { AssignableRole, TeamMember } from '../types/auth';
import { formatDate } from '../types/crm';
import './DashboardPage.css';
import './CrmPages.css';
import './PortalPage.css';

const ROLE_OPTIONS: { value: AssignableRole; label: string }[] = [
  { value: 'customer', label: 'Customer' },
  { value: 'associate', label: 'Associate' },
  { value: 'technician', label: 'Technician' },
];

const INVITE_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Name', required: true },
  { key: 'email', label: 'Email', type: 'email', required: true },
  {
    key: 'role',
    label: 'Role',
    type: 'select',
    options: { associate: 'Associate (office)', technician: 'Technician (field)' },
  },
];
const EMPTY_INVITE: InviteInput = { name: '', email: '', role: 'associate' };

export function TeamPage() {
  const auth = useAuth();
  const confirm = useConfirm();
  const [showRemoved, setShowRemoved] = useState(false);
  const { data, setData, errorMessage, reload } = useLoad(
    (signal) => listUsers(signal).then((r) => r.users),
    'all',
    'We couldn’t load your team. Try again.',
  );
  const [savingId, setSavingId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [adding, setAdding] = useState(false);

  async function changeRole(user: TeamMember, role: AssignableRole) {
    setSavingId(user.id);
    setNotice('');
    setActionError('');
    try {
      const { user: updated } = await setUserRole(user.id, role);
      setData((current) => current?.map((u) => (u.id === updated.id ? updated : u)) ?? null);
      const label = ROLE_OPTIONS.find((o) => o.value === role)?.label.toLowerCase();
      setNotice(`${updated.name} is now ${role === 'associate' ? 'an' : 'a'} ${label}.`);
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : `We couldn’t change ${user.name}’s role.`,
      );
    } finally {
      setSavingId(null);
    }
  }

  /** Runs a row action with the shared busy/notice/error handling. */
  async function act(user: TeamMember, fn: () => Promise<string>) {
    setSavingId(user.id);
    setNotice('');
    setActionError('');
    try {
      setNotice(await fn());
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'That didn’t go through. Try again.');
    } finally {
      setSavingId(null);
    }
  }

  const replace = (user: TeamMember) =>
    setData((current) => current?.map((u) => (u.id === user.id ? user : u)) ?? null);

  async function remove(user: TeamMember) {
    const staff = user.role !== 'customer';
    const ok = await confirm(
      staff
        ? `Remove ${user.name} from the team? They’re signed out right away and can’t log in. Visits still ahead of them go back to unassigned. Work they’ve done keeps their name.`
        : `Remove ${user.name}? They’re signed out and lose access to the customer portal.`,
      { confirmLabel: 'Remove', danger: true },
    );
    if (!ok) return;
    await act(user, async () => {
      const { user: removed, unassigned } = await deactivateUser(user.id);
      // Whether they can be deleted outright is only known after a reload.
      reload();
      replace(removed);
      return unassigned
        ? `${removed.name} was removed. ${unassigned} upcoming ${unassigned === 1 ? 'visit is' : 'visits are'} now unassigned. Hand ${unassigned === 1 ? 'it' : 'them'} out on the Schedule.`
        : `${removed.name} was removed.`;
    });
  }

  async function restore(user: TeamMember) {
    await act(user, async () => {
      const { user: back } = await reactivateUser(user.id);
      replace({ ...back, deletable: false });
      return `${back.name} is back on the team as ${back.role === 'associate' ? 'an' : 'a'} ${back.role}.`;
    });
  }

  async function deleteForGood(user: TeamMember) {
    const ok = await confirm(`Delete ${user.name} for good? This can’t be undone.`, {
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    await act(user, async () => {
      await deleteUser(user.id);
      setData((current) => current?.filter((u) => u.id !== user.id) ?? null);
      return `${user.name} was deleted.`;
    });
  }

  const active = data?.filter((u) => !u.deactivatedAt) ?? [];
  const removed = data?.filter((u) => u.deactivatedAt) ?? [];
  const waiting = active.filter((u) => u.role === 'customer').length;
  const activePages = usePagination(active);
  const removedPages = usePagination(removed, '', 10);

  return (
    <div className="app-shell">
      <title>Team | Lyra</title>
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>Team</h1>
            <p>
              Everyone who signs up starts as a customer, with no access to the CRM. Make them an
              associate or technician to give them access, or add a team member yourself.
            </p>
          </div>
          <button
            className="btn btn-primary"
            disabled={data === null || adding}
            onClick={() => {
              setNotice('');
              setActionError('');
              setAdding(true);
            }}
          >
            Add team member
          </button>
        </div>

        {adding && (
          <EntityForm<InviteInput>
            idPrefix="invite"
            title="Add a team member"
            fields={INVITE_FIELDS}
            initial={EMPTY_INVITE}
            submitLabel="Add and send invite"
            onCancel={() => setAdding(false)}
            onSubmit={async (values) => {
              const { user, invited } = await inviteUser(values);
              setData((current) =>
                [...(current ?? []), user].sort((a, b) =>
                  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
                ),
              );
              setAdding(false);
              setNotice(
                invited
                  ? `${user.name} added. We emailed ${user.email} a link to choose a password.`
                  : `${user.name} added, but the invite email didn’t send. They can use “Forgot password” with ${user.email}.`,
              );
            }}
          />
        )}

        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {actionError && (
          <p className="auth-error" role="alert">
            {actionError}
          </p>
        )}

        {errorMessage ? (
          <div className="auth-error" role="alert">
            {errorMessage}{' '}
            <button className="btn btn-link" onClick={reload}>
              Retry
            </button>
          </div>
        ) : data === null ? (
          <p className="muted" role="status">
            Loading your team…
          </p>
        ) : (
          <>
            <p className="muted">
              {active.length} {active.length === 1 ? 'person' : 'people'}
              {waiting > 0 && `, ${waiting} without staff access`}
            </p>
            <div className="customer-table-scroll" role="region" aria-label="Team" tabIndex={0}>
              <table className="customer-table">
                <caption className="visually-hidden">Team</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Email</th>
                    <th scope="col">Role</th>
                    <th scope="col" className="hide-sm">
                      Joined
                    </th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {activePages.pageItems.map((user) => (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.name}</strong>
                        {user.id === auth.user?.id && <span className="muted"> (you)</span>}
                      </td>
                      <td>{user.email}</td>
                      <td>
                        {user.role === 'manager' ? (
                          'Manager'
                        ) : (
                          <select
                            className="role-select"
                            aria-label={`Role for ${user.name}`}
                            value={user.role}
                            disabled={savingId !== null}
                            onChange={(event) =>
                              void changeRole(user, event.target.value as AssignableRole)
                            }
                          >
                            {ROLE_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="hide-sm nowrap">{formatDate(user.createdAt.slice(0, 10))}</td>
                      <td className="nowrap">
                        {user.role !== 'manager' && user.id !== auth.user?.id && (
                          <button
                            className="btn btn-danger"
                            disabled={savingId !== null}
                            onClick={() => void remove(user)}
                            aria-label={`Remove ${user.name}`}
                          >
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={activePages} noun="people" />

            {removed.length > 0 && (
              <section className="team-removed" aria-labelledby="removed-title">
                <button
                  className="btn btn-link"
                  aria-expanded={showRemoved}
                  aria-controls="removed-list"
                  onClick={() => setShowRemoved(!showRemoved)}
                >
                  <span id="removed-title">
                    {showRemoved ? 'Hide' : 'Show'} removed ({removed.length})
                  </span>
                </button>
                {showRemoved && (
                  <ul id="removed-list" className="portal-list">
                    {removedPages.pageItems.map((user) => (
                      <li key={user.id}>
                        <div>
                          <b>{user.name}</b>
                          <small>
                            {user.email} · was {user.role === 'associate' ? 'an' : 'a'} {user.role}{' '}
                            · removed {formatDate(user.deactivatedAt!.slice(0, 10))}
                          </small>
                        </div>
                        <div className="customer-actions">
                          <button
                            className="btn"
                            disabled={savingId !== null}
                            onClick={() => void restore(user)}
                            aria-label={`Restore ${user.name}`}
                          >
                            Restore
                          </button>
                          {user.deletable && (
                            <button
                              className="btn btn-danger"
                              disabled={savingId !== null}
                              onClick={() => void deleteForGood(user)}
                              aria-label={`Delete ${user.name} for good`}
                            >
                              Delete for good
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {showRemoved && <Pagination pagination={removedPages} noun="removed people" />}
                {showRemoved && (
                  <p className="muted">
                    Removed people keep their name on the work they did. Only someone with no work
                    in the CRM can be deleted for good.
                  </p>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
