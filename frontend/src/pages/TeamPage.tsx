import { useState } from 'react';
import { ApiError } from '../api/client';
import { inviteUser, listUsers, setUserRole, type InviteInput } from '../api/users';
import { AppHeader } from '../components/AppHeader';
import { EntityForm } from '../components/EntityForm';
import { useAuth } from '../hooks/useAuth';
import { useLoad } from '../hooks/useLoad';
import type { FieldDef } from '../lib/forms';
import type { AssignableRole, User } from '../types/auth';
import { formatDate } from '../types/crm';
import './DashboardPage.css';
import './CrmPages.css';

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
  const { data, setData, errorMessage, reload } = useLoad(
    (signal) => listUsers(signal).then((r) => r.users),
    'all',
    'We couldn’t load your team. Try again.',
  );
  const [savingId, setSavingId] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [adding, setAdding] = useState(false);

  async function changeRole(user: User, role: AssignableRole) {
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

  const waiting = data?.filter((u) => u.role === 'customer').length ?? 0;

  return (
    <div className="app-shell">
      <title>Team | Lyra</title>
      <AppHeader />
      <main className="app-main">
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
              {data.length} {data.length === 1 ? 'person' : 'people'}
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
                  </tr>
                </thead>
                <tbody>
                  {data.map((user) => (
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
