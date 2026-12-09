import { useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { createService, deleteService, listServices, updateService } from '../api/services';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { EntityForm } from '../components/EntityForm';
import { toFormValues, type FieldDef } from '../lib/forms';
import { useAuth } from '../hooks/useAuth';
import { useConfirm } from '../hooks/useConfirm';
import { useLoad } from '../hooks/useLoad';
import { usePagination } from '../hooks/usePagination';
import { Pagination } from '../components/Pagination';
import { formatPrice, type Service, type ServiceInput } from '../types/crm';
import './DashboardPage.css';
import './CrmPages.css';

const FIELDS: FieldDef[] = [
  { key: 'name', label: 'Name', required: true },
  { key: 'price', label: 'Price (USD)', type: 'number', step: '0.01', required: true },
  { key: 'description', label: 'Description', type: 'textarea', wide: true },
];
const EMPTY: ServiceInput = { name: '', price: '', description: '' };

type Editing = { mode: 'create' } | { mode: 'edit'; service: Service } | null;

export function ServicesPage() {
  const auth = useAuth();
  const confirm = useConfirm();
  const canEdit = auth.user?.role === 'associate' || auth.user?.role === 'manager';
  const { data, setData, errorMessage, reload } = useLoad(
    (signal) => listServices(signal).then((r) => r.services),
    'all',
    'We couldn’t load services. Try again.',
  );
  const [editing, setEditing] = useState<Editing>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const deleting = useRef(false);

  function saved(service: Service, verb: string) {
    setData((current) => {
      const list = current ?? [];
      const next = list.some((s) => s.id === service.id)
        ? list.map((s) => (s.id === service.id ? service : s))
        : [...list, service];
      return next.sort((a, b) => a.name.localeCompare(b.name));
    });
    setEditing(null);
    setActionError('');
    setNotice(`${service.name} ${verb}.`);
  }

  async function remove(service: Service) {
    if (deleting.current) return;
    const ok = await confirm(`Delete ${service.name}? This can’t be undone.`, {
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    deleting.current = true;
    setDeletingId(service.id);
    setNotice('');
    setActionError('');
    try {
      await deleteService(service.id);
      setData((current) => current?.filter((s) => s.id !== service.id) ?? null);
      setEditing(null);
      setNotice(`${service.name} deleted.`);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : `We couldn’t delete ${service.name}.`);
    } finally {
      deleting.current = false;
      setDeletingId(null);
    }
  }

  const busy = editing !== null || deletingId !== null;
  const pagination = usePagination(data ?? []);

  return (
    <div className="app-shell">
      <title>Services | Lyra</title>
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>Services</h1>
            <p>The plans and add-ons accounts can subscribe to.</p>
          </div>
          {canEdit && (
            <button
              className="btn btn-primary"
              disabled={data === null || busy}
              onClick={() => {
                setNotice('');
                setActionError('');
                setEditing({ mode: 'create' });
              }}
            >
              Add service
            </button>
          )}
        </div>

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

        {editing && (
          <EntityForm
            key={editing.mode === 'edit' ? editing.service.id : 'new'}
            idPrefix="service"
            title={editing.mode === 'edit' ? `Edit ${editing.service.name}` : 'New service'}
            fields={FIELDS}
            initial={
              editing.mode === 'edit'
                ? toFormValues(editing.service, ['name', 'price', 'description'] as const)
                : EMPTY
            }
            submitLabel={editing.mode === 'edit' ? 'Save changes' : 'Add service'}
            onCancel={() => setEditing(null)}
            onSubmit={async (values) => {
              if (editing.mode === 'edit') {
                saved((await updateService(editing.service.id, values)).service, 'updated');
              } else {
                saved((await createService(values)).service, 'added');
              }
            }}
          />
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
            Loading services…
          </p>
        ) : data.length === 0 ? (
          <div className="customer-empty">
            <h2>No services yet</h2>
            <p>
              {canEdit
                ? 'Add a service so you can assign it to accounts.'
                : 'Services added by your office team will appear here.'}
            </p>
          </div>
        ) : (
          <>
            <div
              className="customer-table-scroll"
              role="region"
              aria-label="Service list"
              tabIndex={0}
            >
              <table className="customer-table">
                <caption className="visually-hidden">Services</caption>
                <thead>
                  <tr>
                    <th scope="col">Service</th>
                    <th scope="col">Price</th>
                    <th scope="col">Accounts</th>
                    {canEdit && (
                      <th scope="col">
                        <span className="visually-hidden">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <b>{s.name}</b>
                        {s.description && <small>{s.description}</small>}
                      </td>
                      <td>{formatPrice(s.price)}</td>
                      <td>{s.accountCount}</td>
                      {canEdit && (
                        <td>
                          <div className="customer-actions">
                            <button
                              className="btn btn-link"
                              disabled={busy}
                              onClick={() => setEditing({ mode: 'edit', service: s })}
                              aria-label={`Edit ${s.name}`}
                            >
                              Edit
                            </button>
                            <button
                              className="btn btn-danger"
                              disabled={busy || s.accountCount > 0}
                              title={
                                s.accountCount > 0
                                  ? 'Remove this service from its accounts before deleting it'
                                  : undefined
                              }
                              onClick={() => remove(s)}
                              aria-label={`Delete ${s.name}`}
                            >
                              {deletingId === s.id ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} noun="services" />
          </>
        )}
      </main>
    </div>
  );
}
