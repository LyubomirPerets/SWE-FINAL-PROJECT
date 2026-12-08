// Mirrors src/modules/jobs on the backend.
import type { ServiceType } from './customer';

export type JobStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';

export interface Job {
  id: number;
  accountId: number;
  accountName: string;
  address: string | null;
  serviceType: ServiceType;
  scheduledAt: string;
  assignedTo: number | null;
  technicianName: string | null;
  status: JobStatus;
  notes: string | null;
  /** The job's current invoice, if it has one. */
  invoice: { id: number; amountCents: number; status: 'open' | 'paid' } | null;
  /** When the customer was reminded of this visit, if they have been. */
  reminderSentAt: string | null;
  /** When work began and finished, stamped as the status changes. */
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Technician {
  id: number;
  name: string;
}

/** What the office's job form sends. Empty strings mean "not set". */
export interface JobFormValues {
  accountId: string;
  serviceType: string;
  scheduledAt: string;
  assignedTo: string;
  status: string;
  notes: string;
}

/** $1,234.50 from cents. */
export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString(undefined, { style: 'currency', currency: 'USD' });
}

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  scheduled: 'Scheduled',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** ISO time -> the value a datetime-local input shows, in the browser's time zone. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A datetime-local value (browser's time zone) -> ISO with offset, as the API wants. */
export function fromLocalInput(value: string): string {
  return new Date(value).toISOString();
}
