import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '../api/client';
import { runImport, type ImportKind, type ImportRowResult } from '../api/import';
import { AppHeader } from '../components/AppHeader';
import { Greeting } from '../components/Greeting';
import { headerKey, parseCsv } from '../lib/csv';
import './DashboardPage.css';
import './CrmPages.css';
import './ImportPage.css';

interface Field {
  key: string;
  label: string;
  required?: boolean;
  /** Header spellings (after headerKey) that map to this field automatically. */
  aliases: string[];
}

const FIELDS: Record<ImportKind, Field[]> = {
  leads: [
    {
      key: 'firstName',
      label: 'First name',
      required: true,
      aliases: ['firstname', 'first', 'givenname'],
    },
    {
      key: 'lastName',
      label: 'Last name',
      required: true,
      aliases: ['lastname', 'last', 'surname', 'familyname'],
    },
    { key: 'email', label: 'Email', aliases: ['email', 'emailaddress', 'mail'] },
    { key: 'phone', label: 'Phone', aliases: ['phone', 'phonenumber', 'mobile', 'cell', 'tel'] },
    { key: 'address', label: 'Address', aliases: ['address', 'streetaddress', 'street'] },
    { key: 'service', label: 'Trade', aliases: ['service', 'trade', 'servicetype'] },
    { key: 'status', label: 'Stage', aliases: ['status', 'stage'] },
    {
      key: 'followUpDate',
      label: 'Follow-up date',
      aliases: ['followupdate', 'followup', 'nextfollowup'],
    },
    { key: 'notes', label: 'Notes', aliases: ['notes', 'note', 'comments'] },
  ],
  accounts: [
    {
      key: 'name',
      label: 'Account name',
      required: true,
      aliases: ['name', 'accountname', 'company', 'business', 'customer'],
    },
    {
      key: 'isBusiness',
      label: 'Business? (yes/no)',
      aliases: ['isbusiness', 'business', 'type', 'commercial'],
    },
    {
      key: 'address1',
      label: 'Address',
      aliases: ['address1', 'address', 'street', 'streetaddress'],
    },
    { key: 'address2', label: 'Address line 2', aliases: ['address2', 'unit', 'suite', 'apt'] },
    { key: 'city', label: 'City', aliases: ['city', 'town'] },
    { key: 'state', label: 'State', aliases: ['state', 'st', 'province'] },
    { key: 'zipcode', label: 'ZIP code', aliases: ['zipcode', 'zip', 'postalcode', 'postcode'] },
    {
      key: 'contactFirstName',
      label: 'Contact first name',
      aliases: ['contactfirstname', 'firstname', 'first'],
    },
    {
      key: 'contactLastName',
      label: 'Contact last name',
      aliases: ['contactlastname', 'lastname', 'last'],
    },
    {
      key: 'contactEmail',
      label: 'Contact email',
      aliases: ['contactemail', 'email', 'emailaddress'],
    },
    {
      key: 'contactPhone',
      label: 'Contact phone',
      aliases: ['contactphone', 'phone', 'phonenumber', 'mobile'],
    },
  ],
};

const KIND_LABELS: Record<ImportKind, string> = { leads: 'Leads', accounts: 'Accounts' };

/** Field key → column index, guessed from the headers; each column is used at most once. */
function guessMapping(kind: ImportKind, headers: string[]): Record<string, string> {
  const keys = headers.map(headerKey);
  const used = new Set<number>();
  const mapping: Record<string, string> = {};
  for (const f of FIELDS[kind]) {
    const i = f.aliases.map((a) => keys.indexOf(a)).find((i) => i >= 0 && !used.has(i));
    if (i !== undefined) {
      used.add(i);
      mapping[f.key] = String(i);
    }
  }
  return mapping;
}

type Step =
  | { name: 'pick' }
  | { name: 'map' }
  | { name: 'checked'; results: ImportRowResult[] }
  | { name: 'done'; results: ImportRowResult[]; imported: number };

export function ImportPage() {
  const [params, setParams] = useSearchParams();
  const kind: ImportKind = params.get('kind') === 'accounts' ? 'accounts' : 'leads';
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [data, setData] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [step, setStep] = useState<Step>({ name: 'pick' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** Bumped by Start over and by switching kind, to clear the file input. */
  const [resets, setResets] = useState(0);

  const fields = FIELDS[kind];
  const listPath = kind === 'leads' ? '/dashboard' : '/accounts';

  function reset(nextKind: ImportKind = kind) {
    setFileName('');
    setHeaders([]);
    setData([]);
    setMapping({});
    setStep({ name: 'pick' });
    setError('');
    setResets((n) => n + 1);
    if (nextKind !== kind) setParams({ kind: nextKind }, { replace: true });
  }

  async function readFile(file: File) {
    setError('');
    const rows = parseCsv(await file.text());
    if (rows.length < 2) {
      setError('That file needs a header row and at least one row of data.');
      return;
    }
    if (rows.length - 1 > 2000) {
      setError(`That file has ${rows.length - 1} rows. Import at most 2,000 at a time.`);
      return;
    }
    setFileName(file.name);
    setHeaders(rows[0]!);
    setData(rows.slice(1));
    setMapping(guessMapping(kind, rows[0]!));
    setStep({ name: 'map' });
  }

  /** The file's rows as { fieldKey: value }, using the mapping. */
  const mapped = () =>
    data.map((r) =>
      Object.fromEntries(
        Object.entries(mapping)
          .filter(([, col]) => col !== '')
          .map(([key, col]) => [key, r[Number(col)] ?? '']),
      ),
    );

  async function send(commit: boolean) {
    setBusy(true);
    setError('');
    try {
      const res = await runImport(kind, mapped(), commit);
      setStep(
        commit
          ? { name: 'done', results: res.results, imported: res.imported }
          : { name: 'checked', results: res.results },
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t go through. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const missing = fields.filter((f) => f.required && !mapping[f.key]);
  const results = step.name === 'checked' || step.name === 'done' ? step.results : [];
  const count = (s: ImportRowResult['status']) => results.filter((r) => r.status === s).length;
  const ok = count('ok');
  const rowName = (r: string[]) =>
    kind === 'leads'
      ? [mapping.firstName, mapping.lastName]
          .map((c) => (c ? r[Number(c)] : ''))
          .join(' ')
          .trim()
      : mapping.name
        ? r[Number(mapping.name)]
        : '';

  return (
    <div className="app-shell">
      <AppHeader />
      <main className="app-main">
        <Greeting />
        <div className="page-title">
          <div>
            <h1>Import {KIND_LABELS[kind].toLowerCase()}</h1>
            <p>
              Bring in a spreadsheet saved as CSV. Nothing is saved until you check the rows and
              choose Import.
            </p>
          </div>
          <div className="page-actions">
            <Link className="btn" to={listPath}>
              Back to {KIND_LABELS[kind].toLowerCase()}
            </Link>
          </div>
        </div>

        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}

        <section className="customer-form import-step" aria-labelledby="import-file">
          <h2 id="import-file">1. Choose a file</h2>
          <div className="import-kind" role="group" aria-label="What to import">
            {(['leads', 'accounts'] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={`btn${k === kind ? ' btn-primary' : ''}`}
                aria-pressed={k === kind}
                disabled={busy}
                onClick={() => reset(k)}
              >
                {KIND_LABELS[k]}
              </button>
            ))}
          </div>
          <label className="import-file">
            <span>CSV file</span>
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              key={resets}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void readFile(file);
              }}
            />
          </label>
          {fileName && (
            <p className="muted">
              {fileName}: {data.length} {data.length === 1 ? 'row' : 'rows'}, {headers.length}{' '}
              columns.
            </p>
          )}
          {kind === 'accounts' && (
            <p className="muted">
              Each row becomes an account. Contact columns, when filled in, add that person as the
              account’s first contact.
            </p>
          )}
        </section>

        {step.name !== 'pick' && (
          <section className="customer-form import-step" aria-labelledby="import-map">
            <h2 id="import-map">2. Match the columns</h2>
            <p className="muted">
              We matched what we could from the header row. Leave a field on “Skip” if the file
              doesn’t have it.
            </p>
            <div className="form-grid">
              {fields.map((f) => (
                <div className="form-field" key={f.key}>
                  <label htmlFor={`map-${f.key}`}>
                    {f.label}
                    {f.required && <span aria-hidden="true"> *</span>}
                  </label>
                  <select
                    id={`map-${f.key}`}
                    value={mapping[f.key] ?? ''}
                    disabled={busy || step.name === 'done'}
                    onChange={(e) => {
                      setMapping((m) => ({ ...m, [f.key]: e.target.value }));
                      setStep({ name: 'map' });
                    }}
                  >
                    <option value="">Skip</option>
                    {headers.map((h, i) => (
                      <option key={i} value={String(i)}>
                        {h || `Column ${i + 1}`}
                        {data[0]?.[i] ? ` (e.g. ${data[0][i]!.slice(0, 30)})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            {missing.length > 0 && (
              <p className="muted">
                Choose a column for {missing.map((f) => f.label).join(' and ')}.
              </p>
            )}
            {step.name === 'map' && (
              <div className="form-actions">
                <button
                  className="btn btn-primary"
                  disabled={busy || missing.length > 0}
                  onClick={() => void send(false)}
                >
                  {busy
                    ? 'Checking…'
                    : `Check ${data.length} ${data.length === 1 ? 'row' : 'rows'}`}
                </button>
              </div>
            )}
          </section>
        )}

        {(step.name === 'checked' || step.name === 'done') && (
          <section className="customer-form import-step" aria-labelledby="import-check">
            <h2 id="import-check">3. {step.name === 'done' ? 'Imported' : 'Check and import'}</h2>
            <p role="status" className="import-summary">
              {step.name === 'done' ? (
                <>
                  Imported {step.imported} {step.imported === 1 ? 'row' : 'rows'}.{' '}
                  <Link to={listPath}>See them in {KIND_LABELS[kind].toLowerCase()}</Link>
                </>
              ) : (
                <>
                  {ok} ready to import
                  {count('duplicate') > 0 && `, ${count('duplicate')} already in Lyra or repeated`}
                  {count('invalid') > 0 && `, ${count('invalid')} with problems`}. Rows that aren’t
                  ready are skipped.
                </>
              )}
            </p>
            {step.name === 'checked' && (
              <div className="form-actions">
                <button
                  className="btn btn-primary"
                  disabled={busy || ok === 0}
                  onClick={() => void send(true)}
                >
                  {busy ? 'Importing…' : `Import ${ok} ${ok === 1 ? 'row' : 'rows'}`}
                </button>
                <button className="btn" disabled={busy} onClick={() => reset()}>
                  Start over
                </button>
              </div>
            )}
            <div className="customer-table-scroll" role="region" aria-label="Rows" tabIndex={0}>
              <table className="customer-table compact">
                <thead>
                  <tr>
                    <th scope="col">Row</th>
                    <th scope="col">Name</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.row} className={`import-${r.status}`}>
                      <td>{r.row}</td>
                      <td>{rowName(data[r.row - 1] ?? []) || '—'}</td>
                      <td>
                        {r.status === 'ok' && 'Ready'}
                        {r.status === 'imported' && 'Imported'}
                        {r.status === 'duplicate' && `Skipped: same as ${r.duplicateOf}`}
                        {r.status === 'invalid' && (
                          <>Skipped: {Object.values(r.errors ?? {}).join('; ')}</>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
