// Trades the business offers. Must match src/lib/trades.ts on the backend.
export type ServiceType =
  | 'hvac'
  | 'garage_door'
  | 'painting_interior'
  | 'painting_exterior'
  | 'plumbing'
  | 'flooring'
  | 'tree'
  | 'lawn';
/** The sales pipeline. Only "Convert to account" sets 'converted'; 'lost' can be reopened. */
export type CustomerStatus = 'lead' | 'opportunity' | 'converted' | 'lost';
export type EditableStatus = Exclude<CustomerStatus, 'converted'>;
export type ContactMethod = 'text' | 'call' | 'email';

export interface Customer {
  id: number;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  service: ServiceType;
  status: CustomerStatus;
  preferredContact: ContactMethod;
  /** YYYY-MM-DD */
  followUpDate: string | null;
  notes: string | null;
  createdBy: number | null;
  /** The account this lead became, once converted. */
  accountId: number | null;
  convertedAt: string | null;
  /** When they were marked lost; null unless lost now. */
  lostAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the form sends. Empty strings clear optional fields on the backend. */
export interface CustomerInput {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  service: ServiceType;
  /** Leave out to keep a converted customer's stage. */
  status?: EditableStatus;
  preferredContact: ContactMethod;
  followUpDate: string;
  notes: string;
}

export const SERVICE_LABELS: Record<ServiceType, string> = {
  hvac: 'HVAC',
  garage_door: 'Garage door',
  painting_interior: 'Interior painting',
  painting_exterior: 'Exterior painting',
  plumbing: 'Plumbing',
  flooring: 'Flooring',
  tree: 'Tree services',
  lawn: 'Lawn services',
};

export const STATUS_LABELS: Record<CustomerStatus, string> = {
  lead: 'Lead',
  opportunity: 'Opportunity',
  converted: 'Converted',
  lost: 'Lost',
};

export const EDITABLE_STATUS_LABELS: Record<EditableStatus, string> = {
  lead: STATUS_LABELS.lead,
  opportunity: STATUS_LABELS.opportunity,
  lost: STATUS_LABELS.lost,
};

export const CONTACT_LABELS: Record<ContactMethod, string> = {
  text: 'Text',
  call: 'Call',
  email: 'Email',
};
