// Mirrors src/modules/history on the backend.
import { ACCOUNT_STATUS_LABELS, formatDate, formatDateTime } from './crm';
import { CONTACT_LABELS, SERVICE_LABELS, STATUS_LABELS } from './customer';
import { JOB_STATUS_LABELS, formatCents } from './jobs';
import { QUOTE_STATUS_LABELS } from './quotes';

export type HistoryEntity = 'customer' | 'account' | 'job' | 'invoice' | 'quote';
export type HistoryValue = string | number | boolean | null;

export interface HistoryEntry {
  id: number;
  entity: HistoryEntity;
  entityId: number;
  action: 'created' | 'updated' | 'deleted' | 'converted';
  /** What it was, in words: "Pat Homeowner", "HVAC visit on Dec 9, 2026". */
  label: string;
  changes: Record<string, { from: HistoryValue; to: HistoryValue }>;
  actor: string;
  createdAt: string;
}

const FIELD_LABELS: Record<string, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email',
  phone: 'Phone',
  address: 'Address',
  service: 'Trade',
  serviceType: 'Trade',
  status: 'Status',
  preferredContact: 'Preferred contact',
  followUpDate: 'Follow-up',
  notes: 'Notes',
  name: 'Name',
  isBusiness: 'Business',
  address1: 'Address',
  address2: 'Address line 2',
  city: 'City',
  state: 'State',
  zipcode: 'ZIP',
  startDate: 'Term start',
  endDate: 'Term end',
  services: 'Services',
  scheduledAt: 'Time',
  technician: 'Technician',
  amountCents: 'Amount',
  description: 'Description',
  title: 'Title',
  totalCents: 'Total',
  validUntil: 'Valid until',
  lines: 'Line items',
};

const INVOICE_STATUS: Record<string, string> = { open: 'Due', paid: 'Paid', void: 'Void' };
const STATUS_BY_ENTITY: Record<HistoryEntity, Record<string, string>> = {
  customer: STATUS_LABELS,
  account: ACCOUNT_STATUS_LABELS,
  job: JOB_STATUS_LABELS,
  invoice: INVOICE_STATUS,
  quote: QUOTE_STATUS_LABELS,
};

export const fieldLabel = (field: string) =>
  FIELD_LABELS[field] ?? field.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());

/** A stored value, the way the rest of the app shows it. */
export function formatValue(entity: HistoryEntity, field: string, value: HistoryValue): string {
  if (value === null || value === '') return '(empty)';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number')
    return field.endsWith('Cents') ? formatCents(value) : String(value);
  switch (field) {
    case 'status':
      return STATUS_BY_ENTITY[entity][value] ?? value;
    case 'service':
    case 'serviceType':
      return SERVICE_LABELS[value as keyof typeof SERVICE_LABELS] ?? value;
    case 'preferredContact':
      return CONTACT_LABELS[value as keyof typeof CONTACT_LABELS] ?? value;
    case 'scheduledAt':
      return formatDateTime(value);
    case 'followUpDate':
    case 'startDate':
    case 'endDate':
    case 'validUntil':
      return formatDate(value);
    default:
      return value;
  }
}
