import { useState } from 'react';
import { ApiError } from '../api/client';
import { stopSeries, updateSeries } from '../api/jobs';
import { useConfirm } from '../hooks/useConfirm';
import { formatDate } from '../types/crm';
import { describeSeries, type Job, type Technician } from '../types/jobs';

/**
 * Under a repeating visit's edit form: the form above changes this visit only; this panel
 * changes every upcoming visit, or stops the series.
 */
export function SeriesPanel({
  job,
  technicians,
  onChanged,
}: {
  job: Job & { series: NonNullable<Job['series']> };
  technicians: Technician[];
  /** Called with a message after a change; the caller reloads the list. */
  onChanged: (message: string) => void;
}) {
  const confirm = useConfirm();
  const series = job.series;
  const [assignedTo, setAssignedTo] = useState(
    job.assignedTo === null ? '' : String(job.assignedTo),
  );
  const [notes, setNotes] = useState(job.notes ?? '');
  const [endsOn, setEndsOn] = useState(series.endsOn ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError('');
    try {
      onChanged(await fn());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That didn’t go through. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

  if (series.stopped)
    return (
      <section className="customer-form series-panel" aria-label="Repeating visits">
        <p className="muted">This visit was part of a series that has been stopped.</p>
      </section>
    );

  return (
    <section className="customer-form series-panel" aria-labelledby="series-title">
      <h2 id="series-title">All upcoming visits</h2>
      <p className="muted">
        This visit repeats: {describeSeries(series, formatDate).toLowerCase()}. The form above
        changes only this visit. Changes here apply to every visit still to come. To change the day,
        time or how often, stop this series and start a new one.
      </p>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const r = await updateSeries(series.id, {
              assignedTo: assignedTo ? Number(assignedTo) : null,
              notes,
              endsOn: endsOn || null,
            });
            return [
              `Updated ${plural(r.updated, 'upcoming visit')}.`,
              r.removed ? `Removed ${plural(r.removed, 'visit')} after the end date.` : '',
              r.added ? `Booked ${plural(r.added, 'more visit')}.` : '',
            ]
              .filter(Boolean)
              .join(' ');
          });
        }}
      >
        <fieldset disabled={busy}>
          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="series-tech">Technician</label>
              <select
                id="series-tech"
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
              >
                <option value="">Not assigned yet</option>
                {technicians.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="series-ends">Repeat until (optional)</label>
              <input
                id="series-ends"
                type="date"
                value={endsOn}
                onChange={(e) => setEndsOn(e.target.value)}
              />
            </div>
            <div className="form-field span2">
              <label htmlFor="series-notes">Notes</label>
              <textarea
                id="series-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit">
              Apply to upcoming visits
            </button>
            <span className="spacer" />
            <button
              className="btn btn-danger"
              type="button"
              onClick={async () => {
                const ok = await confirm(
                  `Stop repeating visits to ${job.accountName}? Upcoming visits in this series are removed. Visits already done stay.`,
                  { confirmLabel: 'Stop repeating', danger: true },
                );
                if (!ok) return;
                await run(async () => {
                  const r = await stopSeries(series.id);
                  return `Stopped repeating visits to ${job.accountName}. Removed ${plural(r.removed, 'upcoming visit')}.`;
                });
              }}
            >
              Stop repeating
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
