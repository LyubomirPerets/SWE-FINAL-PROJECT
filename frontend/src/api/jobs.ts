import { requestJson } from './client';
import type { Frequency, Job, JobStatus, Technician } from '../types/jobs';

export interface JobInput {
  accountId?: number;
  serviceType?: string;
  scheduledAt?: string;
  assignedTo?: number | null;
  status?: JobStatus;
  notes?: string;
  /** Makes the visit the first of a repeating series. */
  repeat?: { frequency: Frequency; endsOn: string | null };
}

/** Every job the user may see, or just one account's. */
export function listJobs(signal?: AbortSignal, accountId?: number) {
  const query = accountId === undefined ? '' : `?accountId=${accountId}`;
  return requestJson<{ jobs: Job[] }>(`/api/jobs${query}`, { signal, cache: 'no-store' });
}

/** Jobs scheduled from `from` (inclusive) to `to` (exclusive), ISO times. */
export function listJobsBetween(from: string, to: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ from, to });
  return requestJson<{ jobs: Job[] }>(`/api/jobs?${query}`, { signal, cache: 'no-store' });
}

export function listTechnicians(signal?: AbortSignal) {
  return requestJson<{ technicians: Technician[] }>('/api/jobs/technicians', {
    signal,
    cache: 'no-store',
  });
}

/** `booked` is how many visits a repeating series booked, the first included. */
export function createJob(input: JobInput) {
  return requestJson<{ job: Job; booked?: number }>('/api/jobs', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** Changes every upcoming visit in a series. */
export function updateSeries(
  id: number,
  input: { assignedTo?: number | null; notes?: string; endsOn?: string | null },
) {
  return requestJson<{ updated: number; removed: number; added: number }>(
    `/api/jobs/series/${id}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
}

/** No more visits; upcoming ones are removed. */
export function stopSeries(id: number) {
  return requestJson<{ removed: number }>(`/api/jobs/series/${id}/stop`, { method: 'POST' });
}

/** Technicians may send only status and notes. */
export function updateJob(id: number, input: JobInput) {
  return requestJson<{ job: Job }>(`/api/jobs/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteJob(id: number) {
  return requestJson<void>(`/api/jobs/${id}`, { method: 'DELETE' });
}

export interface ReminderResult {
  jobId: number;
  emails: number;
  texts: number;
  failures: string[];
}

/** Emails and texts the account's contacts a reminder of this visit now. */
export function sendReminder(id: number) {
  return requestJson<{ result: ReminderResult }>(`/api/reminders/jobs/${id}`, {
    method: 'POST',
  });
}
