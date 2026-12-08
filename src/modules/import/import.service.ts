// CSV import of leads and accounts. The browser parses the file and maps its columns to
// our fields; the server checks every row the same way the forms do, flags duplicates
// (of what's already in the CRM, or of an earlier row in the file), and imports the rest.
import { z } from 'zod';
import { pool } from '../../db/pool.js';
import { toE164 } from '../../lib/sms.js';
import { trades } from '../../lib/trades.js';
import { createAccountSchema } from '../accounts/accounts.schema.js';
import { createAccount } from '../accounts/accounts.service.js';
import { createContact } from '../contacts/contacts.service.js';
import { createCustomerSchema } from '../customers/customers.schema.js';
import { createCustomer } from '../customers/customers.service.js';
import { record, subjects } from '../history/history.service.js';

export const importKinds = ['leads', 'accounts'] as const;
export type ImportKind = (typeof importKinds)[number];

/** Field keys each kind accepts from a mapped CSV column. */
export const importFields: Record<ImportKind, readonly string[]> = {
  leads: [
    'firstName',
    'lastName',
    'email',
    'phone',
    'address',
    'service',
    'status',
    'followUpDate',
    'notes',
  ],
  accounts: [
    'name',
    'isBusiness',
    'address1',
    'address2',
    'city',
    'state',
    'zipcode',
    'contactFirstName',
    'contactLastName',
    'contactEmail',
    'contactPhone',
  ],
};

export const importBodySchema = z.object({
  rows: z
    .array(z.record(z.string(), z.string().max(5000)))
    .min(1, 'The file has no rows')
    .max(2000, 'Import at most 2,000 rows at a time'),
  commit: z.boolean().default(false),
});

export interface RowResult {
  /** 1-based row number in the file, not counting the header. */
  row: number;
  status: 'ok' | 'duplicate' | 'invalid' | 'imported';
  /** Field → message, for invalid rows. */
  errors?: Record<string, string>;
  /** What it duplicates, for duplicate rows. */
  duplicateOf?: string;
  /** The created lead or account, once imported. */
  id?: number;
}

const norm = (s: string | undefined) => (s ?? '').trim();
const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
/** Digits of a phone number, as its E.164 form when it has one. */
const phoneKey = (s: string | null | undefined) => toE164(s ?? null) ?? '';

/** "HVAC", "garage door", "Garage_Door", "Tree" → a trade key. */
function tradeKey(value: string): string {
  const v = lower(value).replace(/[\s_-]+/g, ' ');
  if (!v) return '';
  const hit = trades.find(
    (t) =>
      t.key.replace(/_/g, ' ') === v ||
      t.name.toLowerCase() === v ||
      t.name.toLowerCase().startsWith(v),
  );
  return hit?.key ?? value;
}

/** "12/03/2026", "2026-12-03" → YYYY-MM-DD; anything else is left for the schema to reject. */
function isoDate(value: string): string {
  const v = value.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  return us ? `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}` : v;
}

const yes = (v: string) => ['yes', 'y', 'true', '1', 'business', 'commercial'].includes(lower(v));

function errorsOf(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = String(issue.path[0] ?? 'row');
    out[key] ??= issue.message;
  }
  return out;
}

const contactSchema = z
  .object({
    firstName: z.string().trim().min(1, 'Contact first name is required').max(100),
    lastName: z.string().trim().min(1, 'Contact last name is required').max(100),
    emailAddress: z.preprocess(
      (v) => (v === '' ? null : v),
      z.string().trim().email('Enter an email like name@example.com').max(255).nullable(),
    ),
    phone: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(50).nullable()),
  })
  .nullable();

/** Checks every row, and with `commit` imports those that are ok. */
export async function runImport(
  kind: ImportKind,
  rows: Record<string, string>[],
  commit: boolean,
  userId: number,
): Promise<{ results: RowResult[]; imported: number }> {
  return kind === 'leads'
    ? importLeads(rows, commit, userId)
    : importAccounts(rows, commit, userId);
}

async function importLeads(rows: Record<string, string>[], commit: boolean, userId: number) {
  const existing = await pool.query<{ name: string; email: string | null; phone: string | null }>(
    `SELECT first_name || ' ' || last_name AS name, email, phone FROM customers`,
  );
  const byEmail = new Map<string, string>();
  const byPhone = new Map<string, string>();
  for (const c of existing.rows) {
    if (c.email) byEmail.set(lower(c.email), `${c.name} (already in Lyra)`);
    if (phoneKey(c.phone)) byPhone.set(phoneKey(c.phone), `${c.name} (already in Lyra)`);
  }

  const results: RowResult[] = [];
  let imported = 0;
  for (const [i, raw] of rows.entries()) {
    const row = i + 1;
    const parsed = createCustomerSchema.safeParse({
      firstName: norm(raw.firstName),
      lastName: norm(raw.lastName),
      email: norm(raw.email),
      phone: norm(raw.phone),
      address: norm(raw.address),
      service: raw.service?.trim() ? tradeKey(raw.service) : undefined,
      status: raw.status?.trim() ? lower(raw.status) : undefined,
      followUpDate: raw.followUpDate?.trim() ? isoDate(raw.followUpDate) : '',
      notes: norm(raw.notes),
    });
    if (!parsed.success) {
      results.push({ row, status: 'invalid', errors: errorsOf(parsed.error) });
      continue;
    }
    const lead = parsed.data;
    const dup =
      (lead.email && byEmail.get(lower(lead.email))) ||
      (phoneKey(lead.phone) && byPhone.get(phoneKey(lead.phone)));
    if (dup) {
      results.push({ row, status: 'duplicate', duplicateOf: dup });
      continue;
    }
    const label = `${lead.firstName} ${lead.lastName} (row ${row})`;
    if (lead.email) byEmail.set(lower(lead.email), label);
    if (phoneKey(lead.phone)) byPhone.set(phoneKey(lead.phone), label);
    if (!commit) {
      results.push({ row, status: 'ok' });
      continue;
    }
    const created = await createCustomer(lead, userId);
    await record('created', { userId }, null, subjects.customer(created));
    results.push({ row, status: 'imported', id: created.id });
    imported++;
  }
  return { results, imported };
}

async function importAccounts(rows: Record<string, string>[], commit: boolean, userId: number) {
  const existing = await pool.query<{
    name: string;
    address1: string | null;
    email: string | null;
    phone: string | null;
  }>(
    `SELECT a.name, a.address_1 AS address1, c.email_address AS email, c.phone
       FROM accounts a LEFT JOIN contacts c ON c.account_id = a.id`,
  );
  const byNameAddress = new Map<string, string>();
  const byEmail = new Map<string, string>();
  const byPhone = new Map<string, string>();
  const nameAddress = (name: string, address1: string | null | undefined) =>
    `${lower(name)}|${lower(address1)}`;
  for (const a of existing.rows) {
    const label = `${a.name} (already in Lyra)`;
    byNameAddress.set(nameAddress(a.name, a.address1), label);
    if (a.email) byEmail.set(lower(a.email), label);
    if (phoneKey(a.phone)) byPhone.set(phoneKey(a.phone), label);
  }

  const results: RowResult[] = [];
  let imported = 0;
  for (const [i, raw] of rows.entries()) {
    const row = i + 1;
    const account = createAccountSchema.safeParse({
      name: norm(raw.name),
      isBusiness: yes(raw.isBusiness ?? ''),
      address1: norm(raw.address1),
      address2: norm(raw.address2),
      city: norm(raw.city),
      state: norm(raw.state),
      zipcode: norm(raw.zipcode),
    });
    const hasContact = [
      raw.contactFirstName,
      raw.contactLastName,
      raw.contactEmail,
      raw.contactPhone,
    ].some((v) => norm(v));
    const contact = contactSchema.safeParse(
      hasContact
        ? {
            firstName: norm(raw.contactFirstName),
            lastName: norm(raw.contactLastName),
            emailAddress: norm(raw.contactEmail),
            phone: norm(raw.contactPhone),
          }
        : null,
    );
    if (!account.success || !contact.success) {
      const errors = {
        ...(account.success ? {} : errorsOf(account.error)),
        ...(contact.success
          ? {}
          : Object.fromEntries(
              Object.entries(errorsOf(contact.error)).map(([k, m]) => [
                `contact${k[0]!.toUpperCase()}${k.slice(1)}`.replace('EmailAddress', 'Email'),
                m,
              ]),
            )),
      };
      results.push({ row, status: 'invalid', errors });
      continue;
    }
    const a = account.data;
    const c = contact.data;
    const dup =
      byNameAddress.get(nameAddress(a.name, a.address1)) ||
      (c?.emailAddress && byEmail.get(lower(c.emailAddress))) ||
      (phoneKey(c?.phone) && byPhone.get(phoneKey(c?.phone)));
    if (dup) {
      results.push({ row, status: 'duplicate', duplicateOf: dup });
      continue;
    }
    const label = `${a.name} (row ${row})`;
    byNameAddress.set(nameAddress(a.name, a.address1), label);
    if (c?.emailAddress) byEmail.set(lower(c.emailAddress), label);
    if (phoneKey(c?.phone)) byPhone.set(phoneKey(c?.phone), label);
    if (!commit) {
      results.push({ row, status: 'ok' });
      continue;
    }
    const created = await createAccount(a);
    if (c)
      await createContact({
        accountId: created.id,
        ...c,
        address1: a.address1,
        address2: a.address2,
        city: a.city,
        state: a.state,
        zipcode: a.zipcode,
      });
    await record('created', { userId }, null, subjects.account(created));
    results.push({ row, status: 'imported', id: created.id });
    imported++;
  }
  return { results, imported };
}
