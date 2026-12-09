// What GET /api/metrics/summary, /api/metrics/mine and the portal's `history` return.
// Must match src/modules/metrics/metrics.service.ts on the backend.
import type { ServiceType } from './customer';

export type RangeKey = '7d' | '30d' | '90d' | '12m';
export type Bucket = 'day' | 'week' | 'month';

export const RANGES: { key: RangeKey; label: string; long: string }[] = [
  { key: '7d', label: '7 days', long: '7 days' },
  { key: '30d', label: '30 days', long: '30 days' },
  { key: '90d', label: '90 days', long: '90 days' },
  { key: '12m', label: '12 months', long: '12 months' },
];

export interface Period {
  range: RangeKey;
  bucket: Bucket;
  from: string;
  to: string;
  previousFrom: string;
}

export interface SeriesPoint {
  /** Local start of the bucket, YYYY-MM-DD. */
  start: string;
  revenueCents: number;
  jobsCompleted: number;
}

export interface ServiceTotal {
  serviceType: ServiceType;
  name: string;
  jobsCompleted: number;
  revenueCents: number;
}

export interface ManagerSummary {
  period: Period;
  revenue: {
    collectedCents: number;
    previousCents: number;
    outstandingCents: number;
    outstandingCount: number;
    overdueCount: number;
  };
  pipeline: {
    leads: number;
    opportunities: number;
    newLeads: number;
    previousNewLeads: number;
    won: number;
    lost: number;
    winRate: number | null;
    avgDaysToWin: number | null;
  };
  jobs: {
    completed: number;
    previousCompleted: number;
    cancelled: number;
    cancellationRate: number | null;
    nextSevenDays: number;
    inProgress: number;
    avgHours: number | null;
  };
  requests: { open: number; received: number };
  quotes: {
    /** Sent and waiting, right now. */
    openCount: number;
    openCents: number;
    /** Decided within the period. */
    accepted: number;
    acceptedCents: number;
    declined: number;
    acceptRate: number | null;
  };
  series: SeriesPoint[];
  services: ServiceTotal[];
  technicians: {
    id: number;
    name: string;
    completed: number;
    upcoming: number;
    revenueCents: number;
  }[];
  interactions: { type: string; count: number }[];
  renewals: { accountId: number; name: string; endDate: string; daysLeft: number }[];
}

export interface TechnicianSummary {
  period: Period;
  jobs: {
    completed: number;
    previousCompleted: number;
    nextSevenDays: number;
    inProgress: number;
    avgHours: number | null;
  };
  series: SeriesPoint[];
  services: ServiceTotal[];
  upcoming: {
    id: number;
    serviceType: ServiceType;
    scheduledAt: string;
    status: 'scheduled' | 'in_progress';
    accountName: string;
    city: string | null;
  }[];
}

export interface CustomerHistory {
  paidCents: number;
  owedCents: number;
  visitsCompleted: number;
  customerSince: string | null;
  months: { start: string; paidCents: number }[];
  services: { serviceType: ServiceType; name: string; visits: number; paidCents: number }[];
}
