// Mirrors src/modules/quotes on the backend.
import { formatDate } from './crm';
import type { ServiceType } from './customer';

export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'declined';

export interface QuoteLine {
  id: number;
  description: string;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
}

export interface Quote {
  id: number;
  /** "Q-0012" */
  number: string;
  customerId: number | null;
  accountId: number | null;
  recipientName: string;
  /** The lead's stage, for quotes to leads. */
  leadStatus?: string | null;
  serviceType: ServiceType;
  title: string;
  notes: string | null;
  status: QuoteStatus;
  totalCents: number;
  /** YYYY-MM-DD */
  validUntil: string | null;
  sentAt: string | null;
  decidedAt: string | null;
  jobId: number | null;
  createdAt: string;
  updatedAt: string;
  lines: QuoteLine[];
}

/** What the editor sends: prices in dollars, as typed. */
export interface QuoteInput {
  customerId?: number;
  accountId?: number;
  serviceType: ServiceType;
  title: string;
  notes: string;
  validUntil: string;
  lines: { description: string; quantity: string; unitPrice: string }[];
}

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  accepted: 'Accepted',
  declined: 'Declined',
};

/** "Valid until Dec 31, 2026" / "Expired Dec 1, 2026", for open quotes. */
export function validity(quote: Quote, today = new Date()) {
  if (!quote.validUntil || quote.status === 'accepted' || quote.status === 'declined') return '';
  const [y, m, d] = quote.validUntil.split('-').map(Number);
  const end = new Date(y, m - 1, d, 23, 59, 59);
  return `${end < today ? 'Expired' : 'Valid until'} ${formatDate(quote.validUntil)}`;
}
