import type { Quote } from './quotes';
// Mirrors src/modules/portal and src/modules/requests on the backend.
import type { ServiceType } from './customer';
import type { CustomerHistory } from './metrics';
import type { JobStatus } from './jobs';

export interface PortalAccount {
  id: number;
  name: string;
  isBusiness: boolean;
  address: string | null;
  services: string[];
}

export interface PortalVisit {
  id: number;
  accountId: number;
  accountName: string;
  address: string | null;
  serviceType: ServiceType;
  scheduledAt: string;
  status: JobStatus;
  technicianName: string | null;
}

export type RequestStatus = 'open' | 'scheduled' | 'declined' | 'cancelled';

export interface ServiceRequest {
  id: number;
  accountId: number;
  accountName: string;
  requestedBy: number | null;
  requesterName: string | null;
  requesterEmail: string | null;
  serviceType: ServiceType;
  /** YYYY-MM-DD */
  preferredDate: string | null;
  details: string;
  status: RequestStatus;
  jobId: number | null;
  response: string | null;
  createdAt: string;
}

export interface PortalLead {
  id: number;
  serviceType: ServiceType;
  createdAt: string;
}

export interface Invoice {
  id: number;
  jobId: number;
  accountId: number;
  accountName: string;
  serviceType: ServiceType;
  jobScheduledAt: string;
  amountCents: number;
  description: string;
  status: 'open' | 'paid' | 'void';
  paidAt: string | null;
  createdAt: string;
}

export interface PortalSummary {
  emailVerified: boolean;
  accounts: PortalAccount[];
  visits: PortalVisit[];
  requests: ServiceRequest[];
  leads: PortalLead[];
  invoices: Invoice[];
  /** Sent and decided quotes for their accounts. */
  quotes: Quote[];
  /** Spend and visits across their accounts; null without an account. */
  history: PortalHistory | null;
  /** False when Stripe isn't set up: invoices show, but can't be paid online. */
  paymentsEnabled: boolean;
}

export interface RequestInput {
  accountId?: number;
  serviceType: string;
  preferredDate?: string;
  details: string;
  phone?: string;
  address?: string;
}

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  open: 'Waiting for the office',
  scheduled: 'Scheduled',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

export type PortalHistory = CustomerHistory;
