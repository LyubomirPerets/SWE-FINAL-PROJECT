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
  /** The repeating series this visit belongs to, if any. */
  series?: JobSeries | null;
  createdAt: string;
  updatedAt: string;
}

export type Frequency = 'weekly' | 'biweekly' | 'monthly' | 'yearly';

export interface JobSeries {
  id: number;
  frequency: Frequency;
  /** YYYY-MM-DD, or null for "until stopped". */
  endsOn: string | null;
  stopped: boolean;
}

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  monthly: 'Every month',
  yearly: 'Every year',
};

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
  /** '' for a one-off visit, else a Frequency. Only on the create form. */
  repeat: string;
  /** YYYY-MM-DD or ''. */
  endsOn: string;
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

/** The create form's "Repeats" and "Until" fields. */
export const REPEAT_FIELDS = [
  {
    key: 'repeat',
    label: 'Repeats',
    type: 'select',
    options: { '': 'Doesn’t repeat', ...FREQUENCY_LABELS },
  },
  { key: 'endsOn', label: 'Repeat until (optional)', type: 'date' },
] as const;

/** The API's `repeat`, from the form, or undefined for a one-off visit. */
export function repeatFromForm(v: Pick<JobFormValues, 'repeat' | 'endsOn'>) {
  return v.repeat
    ? { frequency: v.repeat as Frequency, endsOn: v.endsOn ? v.endsOn : null }
    : undefined;
}

/** "Every week until Mar 30, 2027" / "Every month" / "Stopped". */
export function describeSeries(s: JobSeries, formatDate: (d: string) => string) {
  if (s.stopped) return 'Repeating stopped';
  return `${FREQUENCY_LABELS[s.frequency]}${s.endsOn ? ` until ${formatDate(s.endsOn)}` : ''}`;
}
