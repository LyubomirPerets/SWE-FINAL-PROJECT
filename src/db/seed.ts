import bcrypt from 'bcryptjs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { pool, closePool, runInCompany } from './pool.js';

const DEMO_COMPANY_ID = 1;

// The well-known password is only for a database on your own machine. Anywhere else
// (the shared Supabase database, which the live site also uses) the seed users would be
// a public login, so SEED_PASSWORD must be set and is never printed.
const LOCAL_SEED_PASSWORD = 'Password123!';

function isLocalDatabase(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function seedPassword(): { password: string; printable: boolean } {
  const fromEnv = process.env.SEED_PASSWORD;
  if (fromEnv) {
    if (fromEnv.length < 12) throw new Error('SEED_PASSWORD must be at least 12 characters');
    return { password: fromEnv, printable: false };
  }
  if (isLocalDatabase(config.DATABASE_URL)) {
    return { password: LOCAL_SEED_PASSWORD, printable: true };
  }
  throw new Error(
    'Set SEED_PASSWORD to seed a remote database: its seed users would otherwise share a public password',
  );
}

const seedUsers = [
  { email: 'manager@example.com', name: 'Morgan Manager', role: 'manager' },
  { email: 'associate@example.com', name: 'Alex Associate', role: 'associate' },
  { email: 'associate2@example.com', name: 'Sam Associate', role: 'associate' },
  { email: 'technician@example.com', name: 'Taylor Technician', role: 'technician' },
] as const;

// [firstName, lastName, email, phone, address, service, status, preferredContact, followUpDate, notes]
const seedCustomers = [
  [
    'Dana',
    'Whitfield',
    'dana.w@example.com',
    '555-0101',
    '14 Maple Ave, Springfield',
    'hvac',
    'opportunity',
    'text',
    '2027-04-01',
    'Carrier furnace, installed 2019. Spring AC tune-up every year.',
  ],
  [
    'Luis',
    'Ortega',
    null,
    '555-0102',
    '820 Oak Ridge Dr, Springfield',
    'garage_door',
    'lead',
    'call',
    null,
    'Genie 2-car door. Torsion spring replaced 2025-03.',
  ],
  [
    'Priya',
    'Shah',
    'priya.shah@example.com',
    '555-0103',
    '3 Birch Ct, Shelbyville',
    'lawn',
    'opportunity',
    'text',
    '2026-11-10',
    'Weekly mowing Apr-Oct. Ask about fall cleanup.',
  ],
  [
    'Tom',
    'Becker',
    'tbecker@example.com',
    null,
    null,
    'hvac',
    'lead',
    'email',
    '2026-11-05',
    'Asked for a quote on a new heat pump.',
  ],
  // Ported from the sample data in PR #19, adapted to the home-services customers table.
  [
    'Marcus',
    'Reyes',
    'marcus.reyes@example.com',
    '980-555-0102',
    '45 Trade St, Apt 200, Charlotte, NC 28202',
    'hvac',
    'opportunity',
    'text',
    '2026-11-20',
    'Renewal discussion for annual maintenance plan, est. $8,000. Tech: Lee Nguyen.',
  ],
  [
    'Priya',
    'Patel',
    'priya.patel@example.com',
    '704-555-0103',
    '9 Harbor Rd, Cornelius, NC 28031',
    'lawn',
    'opportunity',
    'call',
    null,
    'Call after 2pm. Weekly mowing, crew: Lee Nguyen.',
  ],
  [
    'Tom',
    'Alvarez',
    'tom.alvarez@example.com',
    '704-555-0104',
    '310 Park Ave, Davidson, NC 28036',
    'hvac',
    'lead',
    'email',
    '2026-11-06',
    'New customer. Quote sent, est. $4,500. Follow up Friday.',
  ],
  [
    'Jenna',
    'Brooks',
    'jenna.brooks@example.com',
    '980-555-0105',
    '77 Lakeshore Dr, Mooresville, NC 28117',
    'garage_door',
    'lead',
    'text',
    null,
    'Referred by Dana Whitfield.',
  ],
  // One lead per remaining trade, so every service shows up in the pipeline.
  [
    'Rosa',
    'Delgado',
    'rosa.delgado@example.com',
    '704-555-0110',
    '18 Willow Way, Huntersville, NC 28078',
    'plumbing',
    'lead',
    'call',
    '2026-11-24',
    'Water heater is 14 years old and leaking. Wants a replacement quote.',
  ],
  [
    'Kevin',
    'Osei',
    'kevin.osei@example.com',
    '980-555-0111',
    '502 Hillcrest Rd, Matthews, NC 28105',
    'painting_interior',
    'opportunity',
    'email',
    '2026-11-21',
    'Three bedrooms and a hallway. Walkthrough done, estimate $2,100.',
  ],
  [
    'Grace',
    'Lindqvist',
    null,
    '704-555-0112',
    '9 Cedar Bluff Ct, Concord, NC 28027',
    'painting_exterior',
    'lead',
    'text',
    null,
    'Two-story colonial, peeling trim. Wants work done before spring.',
  ],
  [
    'Omar',
    'Haddad',
    'omar.haddad@example.com',
    '980-555-0113',
    '1200 Brookside Ave, Charlotte, NC 28203',
    'flooring',
    'opportunity',
    'call',
    '2026-11-19',
    'LVP in kitchen and living room, about 600 sq ft. Samples dropped off.',
  ],
  [
    'Beth',
    'Nakamura',
    'beth.nakamura@example.com',
    '704-555-0114',
    '44 Oakmont Dr, Mint Hill, NC 28227',
    'tree',
    'lead',
    'email',
    '2026-12-01',
    'Dead oak leaning toward the garage. Needs removal and stump grinding.',
  ],
] as const;

// Accounts, services, contacts, files, account_services, interaction_log and jobs come from
// the SQL files in src/db/seeds/. Order matters: contacts, files and links
// look up accounts and services by name, and interaction log entries look up contacts
// by email, and jobs look up accounts and the seed technician. Every file is safe to run twice.
const sqlSeedDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seeds');
const sqlSeedFiles = [
  'seedAccount.sql',
  'seedService.sql',
  'seedContact.sql',
  'seedFile.sql',
  'seedAccountService.sql',
  'seedInteractionLog.sql',
  'seedJob.sql',
];

// Runs all SQL seed files in one transaction, so a failure leaves nothing half-seeded.
async function seedFromSqlFiles(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const file of sqlSeedFiles) {
      const sql = await readFile(path.join(sqlSeedDir, file), 'utf8');
      // A file with several statements returns one result per statement.
      const result: { rowCount: number | null } | { rowCount: number | null }[] =
        await client.query(sql);
      const rows = [result].flat().reduce((n, r) => n + (r.rowCount ?? 0), 0);
      console.log(`${file}: ${rows} rows changed`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Seeds the demo business (company 1). Other companies' data is out of its reach. */
export function seed(): Promise<void> {
  return runInCompany(DEMO_COMPANY_ID, seedDemoCompany);
}

async function seedDemoCompany(): Promise<void> {
  // Seed users share a published password. Never create them in production.
  if (config.isProduction) {
    throw new Error(
      'Refusing to seed with NODE_ENV=production (seed users have a public password)',
    );
  }
  const { password, printable } = seedPassword();
  const hash = await bcrypt.hash(password, 10);
  for (const u of seedUsers) {
    await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING`,
      [u.email, hash, u.name, u.role],
    );
  }
  console.log(
    `Seeded ${seedUsers.length} users (password: ${printable ? password : 'SEED_PASSWORD'})`,
  );

  // Customers have no unique key (some have no email), so skip any seed customer whose
  // first + last name already exists. Safe to run twice, and new seed rows still get added
  // to an already-seeded database such as the shared Supabase one.
  let added = 0;
  for (const c of seedCustomers) {
    const { rowCount } = await pool.query(
      `INSERT INTO customers (first_name, last_name, email, phone, address, service, status,
         preferred_contact, follow_up_date, notes)
       SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text,
              $9::date, $10::text
       WHERE NOT EXISTS (
         SELECT 1 FROM customers WHERE first_name = $1::text AND last_name = $2::text
       )`,
      [...c],
    );
    added += rowCount ?? 0;
  }
  console.log(`Seeded ${added} new customers (${seedCustomers.length - added} already present)`);

  await seedFromSqlFiles();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await seed();
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    await closePool();
  }
}
