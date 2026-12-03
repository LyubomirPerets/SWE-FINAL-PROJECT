import { ACCOUNT_STATUS_LABELS, type AccountInput } from '../types/crm';

/** One input in an EntityForm. */
export interface FieldDef {
  key: string;
  label: string;
  type?:
    | 'text'
    | 'email'
    | 'tel'
    | 'url'
    | 'number'
    | 'date'
    | 'datetime-local'
    | 'textarea'
    | 'checkbox'
    | 'select';
  options?: Record<string, string>;
  /** Take the full row of the grid. */
  wide?: boolean;
  required?: boolean;
  step?: string;
}

/** Turns nullable API fields into form strings. */
export function toFormValues<T extends object, K extends keyof T>(
  item: T,
  keys: readonly K[],
): Record<K, string> {
  return Object.fromEntries(keys.map((k) => [k, item[k] == null ? '' : String(item[k])])) as Record<
    K,
    string
  >;
}

export const ACCOUNT_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Name', required: true, wide: true },
  { key: 'isBusiness', label: 'Business account', type: 'checkbox', wide: true },
  { key: 'address1', label: 'Address line 1' },
  { key: 'address2', label: 'Address line 2' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'zipcode', label: 'ZIP code' },
  { key: 'status', label: 'Status', type: 'select', options: ACCOUNT_STATUS_LABELS },
  { key: 'startDate', label: 'Start date', type: 'date' },
  { key: 'endDate', label: 'End date', type: 'date' },
];

export const EMPTY_ACCOUNT: AccountInput = {
  isBusiness: true,
  name: '',
  address1: '',
  address2: '',
  city: '',
  state: '',
  zipcode: '',
  status: 'new',
  startDate: '',
  endDate: '',
};
