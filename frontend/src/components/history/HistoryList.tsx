import { useState } from 'react';
import { getHistory, type HistoryQuery } from '../../api/history';
import { useLoad } from '../../hooks/useLoad';
import { formatDateTime } from '../../types/crm';
import { fieldLabel, formatValue, type HistoryEntry } from '../../types/history';
import './history.css';

const FIRST = 10;

const VERBS: Record<HistoryEntry['action'], string> = {
  created: 'added',
  updated: 'changed',
  deleted: 'deleted',
  converted: 'converted',
};

const KIND: Record<HistoryEntry['entity'], string> = {
  customer: 'lead',
  account: 'account',
  job: 'job',
  invoice: 'invoice',
  quote: 'quote',
};

/** Long text (notes, line items) is shown shortened; the full value is in the tooltip. */
const clip = (s: string) => (s.length > 80 ? `${s.slice(0, 77)}…` : s);

function Entry({ entry, showSubject }: { entry: HistoryEntry; showSubject: boolean }) {
  const changes = Object.entries(entry.changes);
  return (
    <li className={`history-entry history-${entry.action}`}>
      <p className="history-line">
        <b>{entry.actor}</b> {VERBS[entry.action]}{' '}
        {entry.action === 'converted' ? 'this lead to an account' : `the ${KIND[entry.entity]}`}
        {showSubject && entry.action !== 'converted' && (
          <>
            {' '}
            <span className="history-subject">{entry.label}</span>
          </>
        )}
        <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
      </p>
      {changes.length > 0 && entry.action !== 'converted' && (
        <ul className="history-changes">
          {changes.map(([field, { from, to }]) => {
            const before = formatValue(entry.entity, field, from);
            const after = formatValue(entry.entity, field, to);
            return (
              <li key={field}>
                <span className="history-field">{fieldLabel(field)}:</span>{' '}
                <del title={before}>{clip(before)}</del> <span aria-hidden="true">→</span>
                <span className="visually-hidden">changed to</span>{' '}
                <ins title={after}>{clip(after)}</ins>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/** Who changed what, newest first; the first ten, then the rest on request. */
export function HistoryList({
  query,
  showSubject = true,
}: {
  query: HistoryQuery;
  /** Name what changed ("the job HVAC visit on…"); off when it's all one thing. */
  showSubject?: boolean;
}) {
  const [all, setAll] = useState(false);
  const key = JSON.stringify(query);
  const { data, errorMessage, reload } = useLoad(
    (signal) => getHistory(query, signal).then((r) => r.history),
    key,
    'We couldn’t load the history.',
  );

  if (errorMessage)
    return (
      <p className="auth-error" role="alert">
        {errorMessage}{' '}
        <button className="btn btn-link" onClick={reload}>
          Retry
        </button>
      </p>
    );
  if (data === null)
    return (
      <p className="muted" role="status">
        Loading history…
      </p>
    );
  if (data.length === 0) return <p className="muted">No changes recorded yet.</p>;
  const shown = all ? data : data.slice(0, FIRST);
  return (
    <>
      <ol className="history-list">
        {shown.map((e) => (
          <Entry key={e.id} entry={e} showSubject={showSubject} />
        ))}
      </ol>
      {data.length > FIRST && (
        <button className="btn btn-link" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${data.length} changes`}
        </button>
      )}
    </>
  );
}
