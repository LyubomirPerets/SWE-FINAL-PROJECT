// CSV downloads of the main lists, for spreadsheets and for moving data elsewhere.
// Times are in the business's time zone, as "YYYY-MM-DD HH:MM", which spreadsheets read as dates.
import { pool } from '../../db/pool.js';
import { BUSINESS_TZ } from '../metrics/metrics.service.js';

const at = (col: string) => `to_char(${col} AT TIME ZONE $1, 'YYYY-MM-DD HH24:MI')`;
const day = (col: string) => `to_char(${col}, 'YYYY-MM-DD')`;
const dollars = (cents: string) => `to_char(${cents} / 100.0, 'FM999999990.00')`;

// Each export: a header row and the query that fills it, in the same column order.
const exportsByName = {
  accounts: {
    headers: [
      'ID',
      'Name',
      'Type',
      'Address',
      'Address 2',
      'City',
      'State',
      'ZIP',
      'Status',
      'Term start',
      'Term end',
      'Primary contact',
      'Contact email',
      'Contact phone',
      'Services',
      'Created',
    ],
    sql: `SELECT a.id, a.name, CASE WHEN a.is_business THEN 'Business' ELSE 'Individual' END,
            a.address_1, a.address_2, a.city, a.state, a.zipcode, a.status,
            ${day('a.start_date')}, ${day('a.end_date')},
            c.first_name || ' ' || c.last_name, c.email_address, c.phone,
            (SELECT string_agg(s.name, '; ' ORDER BY s.name) FROM account_services l
               JOIN services s ON s.id = l.service_id WHERE l.account_id = a.id),
            ${at('a.created_at')}
          FROM accounts a
          LEFT JOIN LATERAL (SELECT * FROM contacts WHERE account_id = a.id
                             ORDER BY id LIMIT 1) c ON true
          ORDER BY lower(a.name), a.id`,
  },
  leads: {
    headers: [
      'ID',
      'First name',
      'Last name',
      'Email',
      'Phone',
      'Address',
      'Trade',
      'Stage',
      'Preferred contact',
      'Next follow-up',
      'Notes',
      'Account ID',
      'Converted',
      'Lost',
      'Created',
    ],
    sql: `SELECT id, first_name, last_name, email, phone, address, service, status,
            preferred_contact, ${day('follow_up_date')}, notes, account_id,
            ${at('converted_at')}, ${at('lost_at')}, ${at('created_at')}
          FROM customers ORDER BY created_at DESC, id DESC`,
  },
  jobs: {
    headers: [
      'ID',
      'Account ID',
      'Account',
      'Trade',
      'Scheduled',
      'Status',
      'Technician',
      'Started',
      'Completed',
      'Invoice amount',
      'Invoice status',
      'Notes',
      'Created',
    ],
    sql: `SELECT j.id, j.account_id, a.name, j.service_type, ${at('j.scheduled_at')}, j.status,
            u.name, ${at('j.started_at')}, ${at('j.completed_at')},
            ${dollars('i.amount_cents')}, i.status, j.notes, ${at('j.created_at')}
          FROM jobs j
          JOIN accounts a ON a.id = j.account_id
          LEFT JOIN users u ON u.id = j.assigned_to
          LEFT JOIN invoices i ON i.job_id = j.id AND i.status <> 'void'
          ORDER BY j.scheduled_at DESC, j.id DESC`,
  },
  invoices: {
    headers: [
      'ID',
      'Job ID',
      'Account',
      'Trade',
      'Amount',
      'Status',
      'Description',
      'Created',
      'Paid',
    ],
    sql: `SELECT i.id, i.job_id, a.name, j.service_type, ${dollars('i.amount_cents')}, i.status,
            i.description, ${at('i.created_at')}, ${at('i.paid_at')}
          FROM invoices i
          JOIN jobs j ON j.id = i.job_id
          JOIN accounts a ON a.id = j.account_id
          ORDER BY i.created_at DESC, i.id DESC`,
  },
} as const;

export type ExportName = keyof typeof exportsByName;
export const exportNames = Object.keys(exportsByName) as [ExportName, ...ExportName[]];

/**
 * One CSV cell. Quotes it when needed, and defuses text a spreadsheet would run as a
 * formula (=, +, -, @, tab, CR at the start): a lead's notes are typed by anyone.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The UTF-8 byte-order mark. */
const BOM = String.fromCharCode(0xfeff);

export async function exportCsv(name: ExportName): Promise<string> {
  const { headers, sql } = exportsByName[name];
  // Every export formats times, so $1 is always the time zone.
  const { rows } = await pool.query({ text: sql, values: [BUSINESS_TZ], rowMode: 'array' });
  const lines = [headers, ...(rows as unknown[][])].map((r) => r.map(csvCell).join(','));
  // The byte-order mark tells Excel the file is UTF-8, so names like "Muñoz" survive.
  return BOM + lines.join('\r\n') + '\r\n';
}
