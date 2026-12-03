// Types for accounts and everything attached to them. They mirror the backend modules in
// src/modules/{accounts,contacts,services,files,interactions}.

export interface AccountServiceLink {
  id: number;
  name: string;
  price: number;
}

export interface Account {
  id: number;
  isBusiness: boolean;
  name: string;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  /** 'expired' automatically once endDate has passed. */
  status: AccountStatus;
  /** YYYY-MM-DD */
  startDate: string | null;
  /** YYYY-MM-DD */
  endDate: string | null;
  contactCount: number;
  services: AccountServiceLink[];
  createdAt: string;
  updatedAt: string;
}

/** What the account form sends. Empty strings clear optional fields on the backend. */
export interface AccountInput {
  isBusiness: boolean;
  name: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  zipcode: string;
  status: AccountStatus;
  startDate: string;
  endDate: string;
}

export type AccountStatus = 'new' | 'renewed' | 'expired';

export const ACCOUNT_STATUS_LABELS: Record<AccountStatus, string> = {
  new: 'New',
  renewed: 'Renewed',
  expired: 'Expired',
};

export interface Contact {
  id: number;
  accountId: number;
  accountName: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  emailAddress: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  state: string | null;
  zipcode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContactInput {
  firstName: string;
  lastName: string;
  phone: string;
  emailAddress: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  zipcode: string;
}

export interface Service {
  id: number;
  name: string;
  description: string | null;
  price: number;
  accountCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ServiceInput {
  name: string;
  description: string;
  /** Sent as typed; the backend parses it. */
  price: string;
}

export interface AccountFile {
  id: number;
  accountId: number;
  fileName: string;
  description: string | null;
  url: string;
  createdAt: string;
}

export interface FileInput {
  fileName: string;
  description: string;
  url: string;
}

export type InteractionType = 'call' | 'email' | 'text' | 'meeting' | 'visit' | 'note';

export interface Interaction {
  id: number;
  contactId: number;
  contactName: string;
  accountId: number;
  type: InteractionType;
  notes: string | null;
  createdAt: string;
}

export interface InteractionInput {
  contactId: number;
  type: InteractionType;
  notes: string;
}

export const INTERACTION_LABELS: Record<InteractionType, string> = {
  call: 'Call',
  email: 'Email',
  text: 'Text',
  meeting: 'Meeting',
  visit: 'Visit',
  note: 'Note',
};

export function formatPrice(price: number) {
  return price.toLocaleString(undefined, { style: 'currency', currency: 'USD' });
}

/** Formats a YYYY-MM-DD date without letting the time zone shift it a day. */
export function formatDate(isoDate: string | null) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y!, m! - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "Phoenix, AZ 85001", skipping blanks. */
export function cityLine(a: { city: string | null; state: string | null; zipcode: string | null }) {
  const cityState = [a.city, a.state].filter(Boolean).join(', ');
  return [cityState, a.zipcode].filter(Boolean).join(' ');
}
