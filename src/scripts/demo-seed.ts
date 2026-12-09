// Demo data for the insights page: 14 months of accounts, customers, jobs, invoices,
// service requests, interactions and quotes, so every chart has a history to show.
//
//   npx tsx src/scripts/demo-seed.ts                    seed (refuses if already seeded)
//   npx tsx src/scripts/demo-seed.ts --wipe             remove exactly what it added
//   npx tsx src/scripts/demo-seed.ts --quotes           add quotes to demo data seeded before
//                                                       016_quotes (fresh seeds include them)
//   --customer <email>   whose portal gets a rich history (default customer@example.com)
//   --remote             required to touch a database that isn't on this machine
//
// Every row it creates is listed in demo_seed_rows, so --wipe deletes those rows and
// nothing else: real accounts, customers and users are never touched. Deleting the demo
// accounts cascades to their contacts, jobs, invoices, requests and interactions.
// The data is random but repeatable (a fixed seed), and dated relative to today.
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import { config } from '../config.js';
import { closePool, pool } from '../db/pool.js';
import { trades, type TradeKey } from '../lib/trades.js';

const DOMAIN = 'lyra-demo.test'; // .test never resolves, so nothing can be emailed there
const MONTHS = 14;
const DAY = 86_400_000;

// ---- Repeatable randomness ------------------------------------------------------------

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261208);
const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
const int = (lo: number, hi: number) => Math.floor(between(lo, hi + 1));
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const chance = (p: number) => rand() < p;
function weighted<T>(entries: readonly (readonly [T, number])[]): T {
  const total = entries.reduce((n, [, w]) => n + w, 0);
  let r = rand() * total;
  for (const [v, w] of entries) if ((r -= w) <= 0) return v;
  return entries.at(-1)![0];
}

// ---- Dates (local business time, converted to UTC by Postgres) ------------------------

const now = Date.now();
const pad = (n: number) => String(n).padStart(2, '0');
const nyParts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
/**
 * The business's wall-clock time at `ms`, as 'YYYY-MM-DD HH:MM'; with `hour`, that day at
 * that hour instead. Postgres turns it back into a timestamp in the same zone.
 */
function local(ms: number, hour?: number, minute = 0): string {
  const p = Object.fromEntries(nyParts.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const time = hour === undefined ? `${p.hour}:${p.minute}` : `${pad(hour)}:${pad(minute)}`;
  return `${p.year}-${p.month}-${p.day} ${time}`;
}
const dateOnly = (ms: number) => local(ms).slice(0, 10);
/** A weekday at or after `ms`. */
function weekday(ms: number): number {
  let t = ms;
  while ([0, 6].includes(new Date(t).getUTCDay())) t += DAY;
  return t;
}

// ---- Names and places -----------------------------------------------------------------

const FIRST = [
  'James',
  'Maria',
  'Robert',
  'Linda',
  'Michael',
  'Patricia',
  'David',
  'Jennifer',
  'William',
  'Elizabeth',
  'Carlos',
  'Aisha',
  'Thomas',
  'Sarah',
  'Daniel',
  'Karen',
  'Marcus',
  'Nancy',
  'Anthony',
  'Lisa',
  'Kevin',
  'Betty',
  'Jason',
  'Sandra',
  'Ryan',
  'Ashley',
  'Gary',
  'Kimberly',
  'Eric',
  'Donna',
  'Juan',
  'Michelle',
  'Brian',
  'Emily',
  'Wei',
  'Priya',
  'Tyrone',
  'Hannah',
  'Diego',
  'Olivia',
  'Samuel',
  'Grace',
  'Omar',
  'Chloe',
  'Nathan',
  'Fatima',
  'Derek',
  'Monica',
  'Victor',
  'Rachel',
  'Hiro',
  'Lauren',
  'Andre',
  'Megan',
  'Tariq',
  'Julia',
  'Ethan',
  'Rosa',
  'Caleb',
  'Ines',
] as const;
const LAST = [
  'Johnson',
  'Williams',
  'Brown',
  'Garcia',
  'Miller',
  'Davis',
  'Rodriguez',
  'Martinez',
  'Hernandez',
  'Lopez',
  'Wilson',
  'Anderson',
  'Thomas',
  'Moore',
  'Jackson',
  'Martin',
  'Lee',
  'Thompson',
  'White',
  'Harris',
  'Clark',
  'Lewis',
  'Robinson',
  'Walker',
  'Young',
  'Allen',
  'King',
  'Wright',
  'Scott',
  'Hill',
  'Green',
  'Adams',
  'Nelson',
  'Baker',
  'Hall',
  'Campbell',
  'Mitchell',
  'Carter',
  'Roberts',
  'Nguyen',
  'Patel',
  'Kim',
  'Okafor',
  'Silva',
  'Novak',
  'Haddad',
  'Fischer',
  'Ramirez',
  'Brooks',
  'Price',
  'Bennett',
  'Wood',
  'Barnes',
  'Ross',
  'Henderson',
  'Coleman',
  'Jenkins',
  'Perry',
  'Powell',
  'Long',
] as const;
const BUSINESSES = [
  'Brightside Dental',
  'Lakeview Apartments',
  'Queen City Bakery',
  'Northside Animal Clinic',
  'Harbor Point HOA',
  'Crescent Yoga Studio',
  'Pinecrest Office Park',
  'Redline Auto Repair',
  'Maple Street Daycare',
  'Summit Fitness',
  'Riverbend Church',
  'Oakwood Senior Living',
  'Blue Heron Cafe',
  'Granite Ridge Storage',
  'Sycamore Law Group',
  'Elm & Ivy Boutique',
  'Copper Kettle Diner',
  'Willow Creek Vet',
  'Ironwood Brewing',
  'Cedar Hill Montessori',
  'Parkside Pediatrics',
  'Trailhead Outfitters',
  'Magnolia Event Hall',
  'Westgate Pharmacy',
  'Foxglove Florist',
  'Stonebridge Realty',
  'Kingfisher Swim School',
  'Hawthorne Insurance',
  'Larkspur Salon',
  'Bluebird Bookshop',
] as const;
const CITIES = [
  ['Charlotte', '28205'],
  ['Charlotte', '28209'],
  ['Charlotte', '28277'],
  ['Huntersville', '28078'],
  ['Cornelius', '28031'],
  ['Davidson', '28036'],
  ['Mooresville', '28117'],
  ['Matthews', '28105'],
  ['Mint Hill', '28227'],
  ['Concord', '28027'],
  ['Pineville', '28134'],
  ['Waxhaw', '28173'],
  ['Indian Trail', '28079'],
  ['Gastonia', '28054'],
] as const;
const STREETS = [
  'Maple Ave',
  'Oak Ridge Dr',
  'Birch Ct',
  'Lakeshore Dr',
  'Willow Way',
  'Hillcrest Rd',
  'Cedar Bluff Ct',
  'Brookside Ave',
  'Oakmont Dr',
  'Park Rd',
  'Providence Rd',
  'Sharon Amity Rd',
  'Monroe Rd',
  'Selwyn Ave',
  'Queens Rd',
  'Carmel Rd',
  'Rea Rd',
  'Ballantyne Commons Pkwy',
  'Mallard Creek Rd',
  'Davidson St',
] as const;
const DEMO_TECHS = ['Jordan Reyes', 'Casey Morgan', 'Riley Brooks', 'Avery Chen'] as const;

// ---- What each trade looks like -------------------------------------------------------

interface TradeShape {
  /** Relative demand by month, January first. */
  season: number[];
  /** Typical invoice range, dollars. */
  price: [number, number];
  /** Occasional big ticket: chance and range. */
  big?: [number, number, number];
  /** Hours on site. */
  hours: [number, number];
  notes: string[];
}
const SHAPES: Record<TradeKey, TradeShape> = {
  hvac: {
    season: [9, 7, 5, 5, 8, 12, 14, 13, 8, 6, 7, 10],
    price: [149, 650],
    big: [0.08, 4200, 8900],
    hours: [1, 4],
    notes: [
      'Annual tune-up. Replaced filter, checked refrigerant.',
      'No heat call. Igniter replaced.',
      'AC not cooling. Capacitor replaced.',
      'Heat pump install, 3 ton.',
      'Thermostat swap to smart model.',
    ],
  },
  garage_door: {
    season: [5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6],
    price: [149, 520],
    big: [0.1, 1400, 3200],
    hours: [1, 2.5],
    notes: [
      'Torsion spring replaced.',
      'Opener not responding. New logic board.',
      'Rollers and cables replaced, door balanced.',
      'New insulated door installed.',
    ],
  },
  painting_interior: {
    season: [8, 8, 7, 6, 5, 4, 4, 4, 5, 6, 8, 9],
    price: [450, 2400],
    big: [0.15, 3200, 6500],
    hours: [4, 9],
    notes: [
      'Two bedrooms and hallway.',
      'Kitchen cabinets refinished.',
      'Living room accent wall and trim.',
      'Whole first floor, two coats.',
    ],
  },
  painting_exterior: {
    season: [1, 1, 4, 8, 11, 12, 11, 11, 10, 7, 3, 1],
    price: [1800, 5200],
    big: [0.2, 6000, 11000],
    hours: [6, 10],
    notes: [
      'Full exterior, siding and trim.',
      'Deck stain and seal.',
      'Trim and shutters only.',
      'Pressure wash and paint front porch.',
    ],
  },
  plumbing: {
    season: [8, 8, 6, 6, 6, 6, 6, 6, 6, 6, 7, 9],
    price: [125, 620],
    big: [0.1, 1500, 3800],
    hours: [1, 3],
    notes: [
      'Leaking supply line under kitchen sink.',
      'Water heater replaced, 50 gal.',
      'Main line clog cleared.',
      'Toilet rebuild in hall bath.',
    ],
  },
  flooring: {
    season: [6, 6, 7, 7, 6, 5, 5, 5, 6, 7, 7, 5],
    price: [850, 3600],
    big: [0.18, 4500, 9500],
    hours: [5, 9],
    notes: [
      'LVP in kitchen and living room.',
      'Hardwood refinish, three rooms.',
      'Tile backsplash and bath floor.',
      'Carpet removed, LVP installed upstairs.',
    ],
  },
  tree: {
    season: [3, 3, 6, 8, 7, 6, 6, 6, 7, 8, 6, 4],
    price: [350, 1600],
    big: [0.12, 2200, 4800],
    hours: [2, 6],
    notes: [
      'Dead oak removed, stump ground.',
      'Crown thinning on two maples.',
      'Storm cleanup, limbs off the roof.',
      'Pine removal near the driveway.',
    ],
  },
  lawn: {
    season: [1, 1, 5, 12, 15, 15, 15, 15, 12, 8, 3, 1],
    price: [45, 180],
    hours: [0.5, 1.5],
    notes: [
      'Weekly mow, edge and blow.',
      'Aeration and overseed.',
      'Spring cleanup and mulch.',
      'Fall leaf cleanup.',
    ],
  },
};
const tradeNames = new Map(trades.map((t) => [t.key, t.name]));

// ---- Plan the rows ---------------------------------------------------------------------

interface Account {
  id: number;
  name: string;
  business: boolean;
  createdMs: number;
  trades: TradeKey[];
  contacts: number[];
}

function planName() {
  return { first: pick(FIRST), last: pick(LAST) };
}
let emailN = 0;
const demoEmail = (first: string, last: string) =>
  `${first}.${last}.${++emailN}`.toLowerCase().replace(/[^a-z0-9.]/g, '') + `@${DOMAIN}`;
const phone = () => `704-555-${String(int(100, 9999)).padStart(4, '0')}`;

async function ids(client: PoolClient, table: string, n: number): Promise<number[]> {
  if (n === 0) return [];
  const { rows } = await client.query<{ id: string }>(
    `SELECT nextval(pg_get_serial_sequence($1, 'id')) AS id FROM generate_series(1, $2)`,
    [table, n],
  );
  return rows.map((r) => Number(r.id));
}

/** INSERT rows given as objects, through json_to_recordset with the given column types. */
async function insert(
  client: PoolClient,
  table: string,
  types: Record<string, string>,
  rows: Record<string, unknown>[],
  select?: Record<string, string>,
) {
  const cols = Object.keys(types);
  const outCols = select ? Object.keys(select) : cols;
  const exprs = select ? Object.values(select) : cols.map((c) => `x.${c}`);
  for (let i = 0; i < rows.length; i += 500) {
    await client.query(
      `INSERT INTO ${table} (${outCols.join(', ')})
       SELECT ${exprs.join(', ')}
       FROM json_to_recordset($1::json) AS x(${cols.map((c) => `${c} ${types[c]}`).join(', ')})`,
      [JSON.stringify(rows.slice(i, i + 500))],
    );
  }
}

async function track(client: PoolClient, tbl: string, rowIds: number[]) {
  await client.query(`INSERT INTO demo_seed_rows (tbl, id) SELECT $1, unnest($2::bigint[])`, [
    tbl,
    rowIds,
  ]);
}

const TZ = `'America/New_York'`;
const at = (col: string) => `(x.${col}::timestamp AT TIME ZONE ${TZ})`;

async function seedDemo(client: PoolClient, customerEmail: string) {
  const windowStart = now - MONTHS * 30.5 * DAY;

  // Technicians: the existing ones plus four demo ones who can't log in.
  const unusable = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
  const techIds = await ids(client, 'users', DEMO_TECHS.length);
  await insert(
    client,
    'users',
    { id: 'bigint', email: 'text', password_hash: 'text', name: 'text' },
    DEMO_TECHS.map((name, i) => ({
      id: techIds[i],
      email: `${name.split(' ')[0]!.toLowerCase()}.tech@${DOMAIN}`,
      password_hash: unusable,
      name,
    })),
    {
      id: 'x.id',
      email: 'x.email',
      password_hash: 'x.password_hash',
      name: 'x.name',
      role: `'technician'`,
      email_verified_at: 'now()',
    },
  );
  await track(client, 'users', techIds);
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM users
      WHERE role = 'technician' AND company_id = 1 AND NOT (id = ANY($1)) ORDER BY id`,
    [techIds],
  );
  // The existing technician (the demo login) gets the biggest share, so their view is busy.
  const techWeights: [number, number][] = [
    ...existing.rows.map((r) => [Number(r.id), 3] as [number, number]),
    ...techIds.map((id, i) => [id, [2.4, 2, 1.6, 1.2][i]!] as [number, number]),
  ];

  // Accounts, with one or two contacts and the trades they buy.
  const accounts: Account[] = [];
  const accountIds = await ids(client, 'accounts', 121);
  const contactRows: Record<string, unknown>[] = [];
  const contactIds = await ids(client, 'contacts', 250);
  let nextContact = 0;
  const people: { first: string; last: string; business: boolean; accountIndex: number }[] = [];
  for (let i = 0; i < 121; i++) {
    const business = i < 120 && chance(0.25);
    const owner = planName();
    const isPortal = i === 120;
    const name = isPortal
      ? 'Doe Residence'
      : business
        ? pick(BUSINESSES) + (chance(0.3) ? ` #${int(2, 4)}` : '')
        : `${owner.first} ${owner.last}`;
    // Older accounts are more common: the business has been growing for a while.
    const createdMs = isPortal
      ? windowStart - 30 * DAY
      : windowStart -
        60 * DAY +
        Math.pow(rand(), 0.8) * (now - 20 * DAY - (windowStart - 60 * DAY));
    const offered: TradeKey[] = business
      ? ['hvac', 'plumbing', 'flooring', 'painting_interior', 'painting_exterior', 'tree']
      : [
          'hvac',
          'lawn',
          'garage_door',
          'plumbing',
          'painting_interior',
          'painting_exterior',
          'tree',
          'flooring',
        ];
    const tradesFor = isPortal
      ? (['hvac', 'lawn', 'garage_door', 'plumbing'] as TradeKey[])
      : [...new Set(Array.from({ length: int(1, 3) }, () => pick(offered)))];
    const acct: Account = {
      id: accountIds[i]!,
      name,
      business,
      createdMs,
      trades: tradesFor,
      contacts: [],
    };
    const nContacts = business ? 2 : 1;
    for (let c = 0; c < nContacts; c++) {
      const who = c === 0 ? owner : planName();
      const id = contactIds[nextContact++]!;
      acct.contacts.push(id);
      contactRows.push({
        id,
        account_id: acct.id,
        first_name: isPortal ? 'Jane' : who.first,
        last_name: isPortal ? 'Doe' : who.last,
        phone: phone(),
        email_address: isPortal ? customerEmail : demoEmail(who.first, who.last),
        created: local(createdMs),
      });
      if (c === 0 && !isPortal) people.push({ ...who, business, accountIndex: i });
    }
    accounts.push(acct);
  }
  const accountRows = accounts.map((a, i) => {
    const [city, zip] = pick(CITIES);
    const start = a.createdMs;
    // A one-year term; most that ran out were renewed, some lapsed.
    let termStart = start;
    let status = 'new';
    while (termStart + 365 * DAY < now) {
      if (chance(0.75) || i === 120) {
        termStart += 365 * DAY;
        status = 'renewed';
      } else {
        status = 'expired';
        break;
      }
    }
    return {
      id: a.id,
      is_business: a.business,
      name: a.name,
      address_1: `${int(100, 9800)} ${pick(STREETS)}`,
      city,
      state: 'NC',
      zipcode: zip,
      status,
      start_date: dateOnly(termStart),
      end_date: dateOnly(termStart + 364 * DAY),
      created: local(a.createdMs),
    };
  });
  await insert(
    client,
    'accounts',
    {
      id: 'bigint',
      is_business: 'boolean',
      name: 'text',
      address_1: 'text',
      city: 'text',
      state: 'text',
      zipcode: 'text',
      status: 'text',
      start_date: 'date',
      end_date: 'date',
      created: 'text',
    },
    accountRows,
    {
      id: 'x.id',
      is_business: 'x.is_business',
      name: 'x.name',
      address_1: 'x.address_1',
      city: 'x.city',
      state: 'x.state',
      zipcode: 'x.zipcode',
      status: 'x.status',
      start_date: 'x.start_date',
      end_date: 'x.end_date',
      created_at: at('created'),
      updated_at: at('created'),
    },
  );
  await track(client, 'accounts', accountIds);
  await insert(
    client,
    'contacts',
    {
      id: 'bigint',
      account_id: 'bigint',
      first_name: 'text',
      last_name: 'text',
      phone: 'text',
      email_address: 'text',
      created: 'text',
    },
    contactRows,
    {
      id: 'x.id',
      account_id: 'x.account_id',
      first_name: 'x.first_name',
      last_name: 'x.last_name',
      phone: 'x.phone',
      email_address: 'x.email_address',
      created_at: at('created'),
      updated_at: at('created'),
    },
  );
  await client.query(
    `INSERT INTO account_services (account_id, service_id)
     SELECT x.account_id, s.id
     FROM json_to_recordset($1::json) AS x(account_id bigint, name text)
     JOIN services s ON s.name = x.name
     ON CONFLICT DO NOTHING`,
    [
      JSON.stringify(
        accounts.flatMap((a) =>
          a.trades.map((t) => ({ account_id: a.id, name: tradeNames.get(t) })),
        ),
      ),
    ],
  );

  // Jobs: about 860 over the past 14 months (growing, seasonal), and ~45 in the next 3 weeks.
  interface PlannedJob {
    id: number;
    account: Account;
    trade: TradeKey;
    atMs: number;
    hour: number;
    status: string;
    tech: number | null;
  }
  const planned: Omit<PlannedJob, 'id'>[] = [];
  const pickAccountFor = (trade: TradeKey, atMs: number) => {
    const open = accounts.slice(0, 120).filter((a) => a.createdMs < atMs - 2 * DAY);
    const fits = open.filter((a) => a.trades.includes(trade));
    return fits.length ? pick(fits) : open.length ? pick(open) : accounts[0]!;
  };
  const monthWeights: number[] = [];
  for (let m = 0; m < MONTHS; m++) monthWeights.push(0.7 + (0.55 * m) / (MONTHS - 1));
  const totalW = monthWeights.reduce((a, b) => a + b, 0);
  const firstMonth = new Date(now - (MONTHS - 1) * 30.5 * DAY);
  for (let m = 0; m < MONTHS; m++) {
    const monthStart = Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + m, 1);
    const monthEnd = Math.min(
      Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + m + 1, 1),
      now - DAY,
    );
    if (monthEnd <= monthStart) continue;
    const calMonth = new Date(monthStart).getUTCMonth();
    const n = Math.round(
      ((900 * monthWeights[m]!) / totalW) * ((monthEnd - monthStart) / (30.5 * DAY)),
    );
    for (let k = 0; k < n; k++) {
      const trade = weighted(trades.map((t) => [t.key, SHAPES[t.key].season[calMonth]!] as const));
      const atMs = weekday(monthStart + rand() * (monthEnd - monthStart));
      if (atMs >= now - DAY) continue;
      planned.push({
        account: pickAccountFor(trade, atMs),
        trade,
        atMs,
        hour: int(8, 15),
        status: weighted([
          ['completed', 92],
          ['cancelled', 8],
        ]),
        tech: weighted(techWeights),
      });
    }
  }
  const today = new Date(now);
  const thisMonth = today.getUTCMonth();
  for (let k = 0; k < 45; k++) {
    const trade = weighted(trades.map((t) => [t.key, SHAPES[t.key].season[thisMonth]!] as const));
    const atMs = weekday(now + between(0.6, 21) * DAY);
    planned.push({
      account: pickAccountFor(trade, now),
      trade,
      atMs,
      hour: int(8, 15),
      status: 'scheduled',
      tech: chance(0.88) ? weighted(techWeights) : null,
    });
  }
  // Two visits under way right now, for the "in progress" counts.
  for (let k = 0; k < 2; k++) {
    const trade = pick(['hvac', 'plumbing'] as const);
    planned.push({
      account: pickAccountFor(trade, now),
      trade,
      atMs: now,
      hour: 8,
      status: 'in_progress',
      tech: weighted(techWeights),
    });
  }
  // The portal customer: a visit or so a month across their four trades, and one coming up.
  const portal = accounts[120]!;
  for (let m = MONTHS - 1; m >= 1; m--) {
    const atMs = weekday(now - m * 30.5 * DAY + between(-5, 5) * DAY);
    const calMonth = new Date(atMs).getUTCMonth();
    const trade = weighted(portal.trades.map((t) => [t, SHAPES[t].season[calMonth]!] as const));
    planned.push({
      account: portal,
      trade,
      atMs,
      hour: int(9, 14),
      status: 'completed',
      tech: weighted(techWeights),
    });
  }
  planned.push({
    account: portal,
    trade: 'hvac',
    atMs: weekday(now + 5 * DAY),
    hour: 10,
    status: 'scheduled',
    tech: existing.rows[0] ? Number(existing.rows[0].id) : techIds[0]!,
  });

  const jobIds = await ids(client, 'jobs', planned.length);
  const jobs: PlannedJob[] = planned.map((p, i) => ({ ...p, id: jobIds[i]! }));
  const jobRows = jobs.map((j) => {
    const shape = SHAPES[j.trade];
    const sched = local(j.atMs, j.hour, pick([0, 0, 30]));
    const startOffset = int(-10, 35);
    const minutes = Math.round(between(shape.hours[0], shape.hours[1]) * 60);
    const createdMs = Math.max(j.account.createdMs, j.atMs - between(2, 20) * DAY);
    return {
      id: j.id,
      account_id: j.account.id,
      service_type: j.trade,
      sched,
      tech: j.tech,
      status: j.status,
      notes: chance(0.6) ? pick(shape.notes) : null,
      created: local(Math.min(createdMs, now - 3600_000)),
      start_offset: j.status === 'completed' || j.status === 'in_progress' ? startOffset : null,
      minutes: j.status === 'completed' ? minutes : null,
    };
  });
  await insert(
    client,
    'jobs',
    {
      id: 'bigint',
      account_id: 'bigint',
      service_type: 'text',
      sched: 'text',
      tech: 'bigint',
      status: 'text',
      notes: 'text',
      created: 'text',
      start_offset: 'int',
      minutes: 'int',
    },
    jobRows,
    {
      id: 'x.id',
      account_id: 'x.account_id',
      service_type: 'x.service_type',
      scheduled_at: at('sched'),
      assigned_to: 'x.tech',
      status: 'x.status',
      notes: 'x.notes',
      created_at: at('created'),
      // In progress "now" started an hour ago; the rest started near their slot.
      started_at: `CASE WHEN x.status = 'in_progress' THEN now() - interval '1 hour'
                        WHEN x.start_offset IS NOT NULL THEN ${at('sched')} + make_interval(mins => x.start_offset) END`,
      completed_at: `CASE WHEN x.minutes IS NOT NULL THEN ${at('sched')} + make_interval(mins => x.start_offset + x.minutes) END`,
      updated_at: `COALESCE(CASE WHEN x.minutes IS NOT NULL THEN ${at('sched')} + make_interval(mins => x.start_offset + x.minutes) END, ${at('created')})`,
      // Marked as already reminded, so the reminder worker never emails demo contacts.
      reminder_sent_at: 'now()',
    },
  );
  // The "now" visits were planned at 8am today; move them to an hour ago.
  await client.query(
    `UPDATE jobs SET scheduled_at = now() - interval '70 minutes'
     WHERE id = ANY($1) AND status = 'in_progress'`,
    [jobIds],
  );

  // Invoices for most completed jobs. Old ones are almost all paid; recent ones often open.
  const invoiceRows: Record<string, unknown>[] = [];
  for (const j of jobs) {
    if (j.status !== 'completed') continue;
    const isPortal = j.account === portal;
    if (!isPortal && chance(0.08)) continue;
    const shape = SHAPES[j.trade];
    const big = shape.big && chance(shape.big[0]);
    const dollars = big
      ? between(shape.big![1], shape.big![2])
      : between(shape.price[0], shape.price[1]);
    const cents = Math.round(dollars) * 100 - (chance(0.5) ? 0 : 1);
    const ageDays = (now - j.atMs) / DAY;
    const base = {
      job_id: j.id,
      cents,
      description: `${tradeNames.get(j.trade)}: ${pick(shape.notes)}`,
      sched: local(j.atMs, 17),
    };
    if (!isPortal && chance(0.012)) {
      // Voided and reissued at a corrected price.
      invoiceRows.push({ ...base, status: 'void', pay_days: null });
      invoiceRows.push({
        ...base,
        cents: Math.round(cents * 0.9),
        status: 'paid',
        pay_days: between(1, 12),
      });
      continue;
    }
    const open = isPortal ? ageDays < 40 : ageDays > 30 ? chance(0.01) : chance(0.35);
    invoiceRows.push({
      ...base,
      status: open ? 'open' : 'paid',
      pay_days: open ? null : between(0.1, Math.min(14, Math.max(0.2, ageDays - 0.1))),
    });
  }
  await insert(
    client,
    'invoices',
    {
      job_id: 'bigint',
      cents: 'int',
      description: 'text',
      status: 'text',
      sched: 'text',
      pay_days: 'float8',
    },
    invoiceRows,
    {
      job_id: 'x.job_id',
      amount_cents: 'x.cents',
      description: 'x.description',
      status: 'x.status',
      paid_at: `CASE WHEN x.pay_days IS NOT NULL THEN LEAST(${at('sched')} + make_interval(secs => x.pay_days * 86400), now() - interval '5 minutes') END`,
      created_at: at('sched'),
      updated_at: `COALESCE(CASE WHEN x.pay_days IS NOT NULL THEN LEAST(${at('sched')} + make_interval(secs => x.pay_days * 86400), now() - interval '5 minutes') END, ${at('sched')})`,
    },
  );

  // Customers: residential accounts mostly came through the pipeline; plus open and lost leads.
  const customerRows: Record<string, unknown>[] = [];
  for (const p of people) {
    if (!chance(p.business ? 0.45 : 0.85)) continue;
    const a = accounts[p.accountIndex]!;
    const createdMs = a.createdMs - between(3, 30) * DAY;
    customerRows.push({
      first: p.first,
      last: p.last,
      email: demoEmail(p.first, p.last),
      phone: phone(),
      service: a.trades[0],
      status: 'converted',
      account_id: a.id,
      created: local(createdMs),
      converted: local(a.createdMs),
      lost: null,
      follow_up: null,
      notes: 'Converted after an on-site estimate.',
    });
  }
  const others = 250 - customerRows.length;
  for (let k = 0; k < others; k++) {
    const who = planName();
    const recent = k < 62;
    const createdMs = recent
      ? now - between(0.2, 45) * DAY
      : windowStart + Math.pow(rand(), 0.85) * (now - 45 * DAY - windowStart);
    const status = recent
      ? weighted([
          ['lead', 50],
          ['opportunity', 32],
          ['lost', 18],
        ])
      : weighted([
          ['lost', 90],
          ['lead', 5],
          ['opportunity', 5],
        ]);
    const lostMs = Math.min(createdMs + between(6, 50) * DAY, now - 3600_000);
    const trade = weighted(
      trades.map((t) => [t.key, SHAPES[t.key].season[new Date(createdMs).getUTCMonth()]!] as const),
    );
    customerRows.push({
      first: who.first,
      last: who.last,
      email: chance(0.8) ? demoEmail(who.first, who.last) : null,
      phone: phone(),
      service: trade,
      status,
      account_id: null,
      created: local(createdMs),
      converted: null,
      lost: status === 'lost' ? local(lostMs) : null,
      follow_up:
        status === 'lead' || status === 'opportunity'
          ? dateOnly(now + between(-3, 14) * DAY)
          : null,
      notes:
        status === 'lost'
          ? pick([
              'Went with another company.',
              'Price was too high for them.',
              'Stopped responding after the quote.',
              'Decided to put it off until next year.',
              'DIY in the end.',
            ])
          : pick([
              'Asked for a quote.',
              'Referred by a neighbor.',
              'Found us online.',
              'Wants a visit next week.',
              'Estimate sent, waiting to hear back.',
            ]),
    });
  }
  const customerIds = await ids(client, 'customers', customerRows.length);
  await insert(
    client,
    'customers',
    {
      id: 'bigint',
      first: 'text',
      last: 'text',
      email: 'text',
      phone: 'text',
      service: 'text',
      status: 'text',
      account_id: 'bigint',
      created: 'text',
      converted: 'text',
      lost: 'text',
      follow_up: 'date',
      notes: 'text',
    },
    customerRows.map((c, i) => ({ ...c, id: customerIds[i] })),
    {
      id: 'x.id',
      first_name: 'x.first',
      last_name: 'x.last',
      email: 'x.email',
      phone: 'x.phone',
      service: 'x.service',
      status: 'x.status',
      preferred_contact: `(ARRAY['text', 'call', 'email'])[1 + (x.id % 3)::int]`,
      follow_up_date: 'x.follow_up',
      notes: 'x.notes',
      account_id: 'x.account_id',
      converted_at: `CASE WHEN x.converted IS NOT NULL THEN ${at('converted')} END`,
      lost_at: `CASE WHEN x.lost IS NOT NULL THEN ${at('lost')} END`,
      created_at: at('created'),
      updated_at: `COALESCE(CASE WHEN x.converted IS NOT NULL THEN ${at('converted')} END, CASE WHEN x.lost IS NOT NULL THEN ${at('lost')} END, ${at('created')})`,
    },
  );
  await track(client, 'customers', customerIds);

  // Service requests from existing accounts: most became jobs, some were declined or withdrawn.
  const requestRows: Record<string, unknown>[] = [];
  const jobsByAccount = new Map<number, PlannedJob[]>();
  for (const j of jobs)
    jobsByAccount.set(j.account.id, [...(jobsByAccount.get(j.account.id) ?? []), j]);
  for (let k = 0; k < 150; k++) {
    const recent = k < 14;
    const createdMs = recent
      ? now - between(0.1, 6) * DAY
      : windowStart + rand() * (now - 7 * DAY - windowStart);
    const later = (jobsByAccount.size ? [...jobsByAccount.values()] : [])
      .flat()
      .filter(
        (j) => j.atMs > createdMs + DAY && j.atMs < createdMs + 21 * DAY && j.account !== portal,
      );
    const wanted = recent
      ? weighted([
          ['open', 85],
          ['cancelled', 15],
        ])
      : weighted([
          ['scheduled', 72],
          ['declined', 12],
          ['cancelled', 16],
        ]);
    const job = wanted === 'scheduled' && later.length ? pick(later) : null;
    // A request we couldn't match to a visit was turned down instead.
    const status = wanted === 'scheduled' && !job ? 'declined' : wanted;
    const account = job ? job.account : pickAccountFor(pick(trades).key, createdMs);
    const trade = job ? job.trade : pick(account.trades);
    requestRows.push({
      account_id: account.id,
      service_type: trade,
      preferred: dateOnly(createdMs + between(2, 10) * DAY),
      details: pick([
        'Can someone come take a look?',
        'Same issue as last time, it is back.',
        'Looking to get this done before the holidays.',
        'Please call before coming, dog in the yard.',
        'Need a quote first.',
        'Making a noise again since last week.',
      ]),
      status,
      job_id: job?.id ?? null,
      response:
        status === 'scheduled'
          ? 'Booked. See you then!'
          : status === 'declined'
            ? pick([
                'We do not cover that area, sorry.',
                'Fully booked that week; please try again.',
              ])
            : null,
      created: local(createdMs),
    });
  }
  await insert(
    client,
    'service_requests',
    {
      account_id: 'bigint',
      service_type: 'text',
      preferred: 'date',
      details: 'text',
      status: 'text',
      job_id: 'bigint',
      response: 'text',
      created: 'text',
    },
    requestRows,
    {
      account_id: 'x.account_id',
      service_type: 'x.service_type',
      preferred_date: 'x.preferred',
      details: 'x.details',
      status: 'x.status',
      job_id: 'x.job_id',
      response: 'x.response',
      created_at: at('created'),
      updated_at: at('created'),
    },
  );

  // Interactions with account contacts, growing over time.
  const interactionRows: Record<string, unknown>[] = [];
  const contactsByAccount = accounts.slice(0, 120);
  for (let k = 0; k < 1500; k++) {
    const createdMs = windowStart + Math.pow(rand(), 0.8) * (now - windowStart - 3600_000);
    const open = contactsByAccount.filter((a) => a.createdMs < createdMs);
    const account = open.length ? pick(open) : contactsByAccount[0]!;
    const type = weighted([
      ['call', 35],
      ['email', 25],
      ['text', 20],
      ['visit', 8],
      ['meeting', 5],
      ['note', 7],
    ] as const);
    const notes: Record<string, string[]> = {
      call: [
        'Confirmed appointment time.',
        'Called about the estimate.',
        'Left a voicemail.',
        'Discussed scheduling options.',
      ],
      email: [
        'Sent the invoice.',
        'Sent a quote for review.',
        'Followed up on the estimate.',
        'Shared before/after photos.',
      ],
      text: [
        'Tech is on the way.',
        'Running 15 minutes late.',
        'Reminder for tomorrow.',
        'Thanks for the review!',
      ],
      visit: ['On-site estimate.', 'Walkthrough with the owner.', 'Follow-up inspection.'],
      meeting: ['Contract renewal discussion.', 'Quarterly maintenance review.'],
      note: [
        'Gate code on file.',
        'Prefers afternoon appointments.',
        'Has two dogs, keep the gate closed.',
        'Owner travels a lot; text first.',
      ],
    };
    interactionRows.push({
      contact_id: pick(account.contacts),
      type,
      notes: pick(notes[type]!),
      created: local(createdMs),
    });
  }
  await insert(
    client,
    'interaction_log',
    { contact_id: 'bigint', type: 'text', notes: 'text', created: 'text' },
    interactionRows,
    { contact_id: 'x.contact_id', type: 'x.type', notes: 'x.notes', created_at: at('created') },
  );

  return {
    technicians: techIds.length,
    accounts: accounts.length,
    contacts: contactRows.length,
    customers: customerRows.length,
    jobs: jobs.length,
    invoices: invoiceRows.length,
    requests: requestRows.length,
    interactions: interactionRows.length,
  };
}

// ---- Quotes (migration 016) ----------------------------------------------------------------

const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

/** 1–3 priced lines for a job in this trade, in dollars. */
function quoteLines(trade: TradeKey) {
  const shape = SHAPES[trade];
  const big = shape.big && chance(shape.big[0]);
  const total = big ? between(shape.big![1], shape.big![2]) : between(...shape.price);
  const title = pick(shape.notes).replace(/\.$/, '');
  const hours = Math.max(0.5, Math.round(between(...shape.hours) * 2) / 2);
  const rate = pick([85, 95, 110, 125]);
  const labour = Math.min(total * 0.45, hours * rate);
  const lines = [{ description: title, quantity: 1, unit: round5(total - labour) }];
  if (labour >= 40) lines.push({ description: 'Labor (hours)', quantity: hours, unit: rate });
  if (chance(0.35))
    lines.push({
      description: 'Materials and disposal',
      quantity: 1,
      unit: round5(between(40, 240)),
    });
  return { title, lines };
}

interface QuotePlan {
  customer_id: number | null;
  account_id: number | null;
  trade: TradeKey;
  status: 'draft' | 'sent' | 'accepted' | 'declined';
  createdMs: number;
  sentMs: number | null;
  decidedMs: number | null;
}

/**
 * Quotes that fit the demo's story: opportunities have one out (or in draft), lost leads
 * declined theirs, converted leads accepted theirs, and some accounts have an upsell going.
 * Works on a fresh seed and on demo data seeded before quotes existed (--quotes).
 */
async function seedQuotes(client: PoolClient) {
  const { rows: people } = await client.query<{
    id: string;
    status: string;
    service: TradeKey;
    created_at: Date;
    converted_at: Date | null;
    lost_at: Date | null;
    account_id: string | null;
  }>(
    `SELECT c.id, c.status, c.service, c.created_at, c.converted_at, c.lost_at, c.account_id
       FROM customers c JOIN demo_seed_rows d ON d.tbl = 'customers' AND d.id = c.id
      ORDER BY c.id`,
  );
  const { rows: accounts } = await client.query<{ id: string; trade: TradeKey | null }>(
    `SELECT a.id, (SELECT j.service_type FROM jobs j WHERE j.account_id = a.id
                    ORDER BY j.scheduled_at DESC LIMIT 1) AS trade
       FROM accounts a JOIN demo_seed_rows d ON d.tbl = 'accounts' AND d.id = a.id
      ORDER BY a.id`,
  );

  const plans: QuotePlan[] = [];
  const daysAgo = (lo: number, hi: number) => now - between(lo, hi) * DAY;
  for (const c of people) {
    const created = c.created_at.getTime();
    const base = { customer_id: Number(c.id), account_id: null, trade: c.service };
    if (c.status === 'opportunity') {
      if (chance(0.75)) {
        const sent = Math.max(created + DAY, daysAgo(1, 35));
        plans.push({
          ...base,
          status: 'sent',
          createdMs: sent - between(0, 2) * DAY,
          sentMs: sent,
          decidedMs: null,
        });
      } else if (chance(0.6)) {
        plans.push({
          ...base,
          status: 'draft',
          createdMs: Math.max(created, daysAgo(0, 6)),
          sentMs: null,
          decidedMs: null,
        });
      }
    } else if (c.status === 'lost' && c.lost_at && chance(0.6)) {
      const decided = c.lost_at.getTime();
      const sent = Math.max(created, decided - between(3, 20) * DAY);
      plans.push({
        ...base,
        status: 'declined',
        createdMs: sent,
        sentMs: sent,
        decidedMs: decided,
      });
    } else if (c.status === 'converted' && c.converted_at && c.account_id && chance(0.7)) {
      const decided = c.converted_at.getTime();
      const sent = Math.max(created, decided - between(2, 14) * DAY);
      plans.push({
        ...base,
        customer_id: null,
        account_id: Number(c.account_id),
        status: 'accepted',
        createdMs: sent,
        sentMs: sent,
        decidedMs: decided,
      });
    }
  }
  for (const a of accounts) {
    if (!a.trade) continue;
    const base = { customer_id: null, account_id: Number(a.id), trade: a.trade };
    const roll = rand();
    if (roll < 0.12) {
      const sent = daysAgo(1, 30);
      plans.push({ ...base, status: 'sent', createdMs: sent - DAY, sentMs: sent, decidedMs: null });
    } else if (roll < 0.22) {
      const decided = daysAgo(5, 360);
      const sent = decided - between(3, 15) * DAY;
      plans.push({
        ...base,
        status: 'declined',
        createdMs: sent,
        sentMs: sent,
        decidedMs: decided,
      });
    } else if (roll < 0.34) {
      const decided = daysAgo(3, 360);
      const sent = decided - between(2, 10) * DAY;
      plans.push({
        ...base,
        status: 'accepted',
        createdMs: sent,
        sentMs: sent,
        decidedMs: decided,
      });
    } else if (roll < 0.4) {
      plans.push({
        ...base,
        status: 'draft',
        createdMs: daysAgo(0, 5),
        sentMs: null,
        decidedMs: null,
      });
    }
  }

  // The portal demo account always has a quote waiting for an answer.
  const { rows: home } = await client.query<{ id: string; trade: TradeKey | null }>(
    `SELECT a.id, (SELECT service_type FROM jobs WHERE account_id = a.id
                    ORDER BY scheduled_at DESC LIMIT 1) AS trade
       FROM accounts a JOIN demo_seed_rows d ON d.tbl = 'accounts' AND d.id = a.id
      WHERE a.name = 'Doe Residence' LIMIT 1`,
  );
  const homeId = home[0] ? Number(home[0].id) : null;
  if (homeId && !plans.some((q) => q.account_id === homeId && q.status === 'sent')) {
    const sent = daysAgo(1, 4);
    plans.push({
      customer_id: null,
      account_id: homeId,
      trade: 'painting_exterior',
      status: 'sent',
      createdMs: sent - DAY,
      sentMs: sent,
      decidedMs: null,
    });
  }

  const quoteIds = await ids(client, 'quotes', plans.length);
  const quoteRows: Record<string, unknown>[] = [];
  const lineRows: Record<string, unknown>[] = [];
  plans.forEach((q, i) => {
    const id = quoteIds[i]!;
    const { title, lines } = quoteLines(q.trade);
    const touched = q.decidedMs ?? q.sentMs ?? q.createdMs;
    quoteRows.push({
      id,
      customer_id: q.customer_id,
      account_id: q.account_id,
      service_type: q.trade,
      title,
      status: q.status,
      valid_until: q.sentMs ? dateOnly(q.sentMs + 30 * DAY) : null,
      created: local(q.createdMs),
      sent: q.sentMs ? local(q.sentMs) : null,
      decided: q.decidedMs ? local(q.decidedMs) : null,
      touched: local(touched),
    });
    lines.forEach((l, j) =>
      lineRows.push({
        quote_id: id,
        position: j + 1,
        description: l.description,
        quantity: l.quantity,
        unit_price_cents: Math.round(l.unit * 100),
      }),
    );
  });
  await insert(
    client,
    'quotes',
    {
      id: 'bigint',
      customer_id: 'bigint',
      account_id: 'bigint',
      service_type: 'text',
      title: 'text',
      status: 'text',
      valid_until: 'date',
      created: 'text',
      sent: 'text',
      decided: 'text',
      touched: 'text',
    },
    quoteRows,
    {
      id: 'x.id',
      customer_id: 'x.customer_id',
      account_id: 'x.account_id',
      service_type: 'x.service_type',
      title: 'x.title',
      status: 'x.status',
      valid_until: 'x.valid_until',
      created_at: at('created'),
      sent_at: `CASE WHEN x.sent IS NOT NULL THEN ${at('sent')} END`,
      decided_at: `CASE WHEN x.decided IS NOT NULL THEN ${at('decided')} END`,
      updated_at: at('touched'),
    },
  );
  await insert(
    client,
    'quote_lines',
    {
      quote_id: 'bigint',
      position: 'int',
      description: 'text',
      quantity: 'numeric',
      unit_price_cents: 'int',
    },
    lineRows,
  );
  await client.query(
    `UPDATE quotes q SET total_cents = (
       SELECT COALESCE(sum(round(l.quantity * l.unit_price_cents)), 0)::int
         FROM quote_lines l WHERE l.quote_id = q.id)
      WHERE q.id = ANY($1)`,
    [quoteIds],
  );
  await track(client, 'quotes', quoteIds);
  return { quotes: quoteRows.length, quoteLines: lineRows.length };
}

const hasMigration = async (client: PoolClient, name: string) =>
  (await client.query(`SELECT 1 FROM schema_migrations WHERE name = $1`, [name])).rowCount! > 0;

// ---- Wipe -------------------------------------------------------------------------------

async function wipe(client: PoolClient) {
  const counts: Record<string, number> = {};
  for (const tbl of ['customers', 'accounts', 'users'] as const) {
    // Accounts cascade to contacts, files, services, jobs (and invoices), requests and interactions.
    const { rowCount } = await client.query(
      `DELETE FROM ${tbl} WHERE id IN (SELECT id FROM demo_seed_rows WHERE tbl = $1)`,
      [tbl],
    );
    counts[tbl] = rowCount ?? 0;
  }
  await client.query('DROP TABLE demo_seed_rows');
  return counts;
}

// ---- CLI ---------------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const wiping = args.includes('--wipe');
  const customerFlag = args.indexOf('--customer');
  const customerEmail = customerFlag >= 0 ? args[customerFlag + 1] : 'customer@example.com';
  if (!customerEmail || customerEmail.startsWith('--'))
    throw new Error('--customer needs an email');
  const host = new URL(config.DATABASE_URL).hostname;
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  if (!isLocal && !args.includes('--remote')) {
    throw new Error(
      `DATABASE_URL points at ${host}. Add --remote to ${wiping ? 'wipe demo data there' : 'seed it'}.`,
    );
  }
  console.log(`${wiping ? 'Wiping demo data from' : 'Seeding demo data into'} ${host}`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ exists: boolean }>(
      `SELECT to_regclass('demo_seed_rows') IS NOT NULL AS exists`,
    );
    if (wiping) {
      if (!rows[0]!.exists) {
        console.log('No demo data to wipe.');
        await client.query('ROLLBACK');
        return;
      }
      const counts = await wipe(client);
      await client.query('COMMIT');
      console.log('Removed', counts, '(and everything under those accounts)');
      return;
    }
    if (rows[0]!.exists && args.includes('--quotes')) {
      // Demo data from before quotes existed: add just the quotes.
      if (!(await hasMigration(client, '016_quotes.sql')))
        throw new Error('Run the migrations first: quotes need 016_quotes.sql.');
      const { rowCount } = await client.query(
        `SELECT 1 FROM demo_seed_rows WHERE tbl = 'quotes' LIMIT 1`,
      );
      if (rowCount) throw new Error('The demo data already has quotes.');
      const counts = await seedQuotes(client);
      await client.query('COMMIT');
      console.log('Added', counts);
      return;
    }
    if (rows[0]!.exists) throw new Error('Demo data is already there. Run with --wipe first.');
    const { rows: migrated } = await client.query(
      `SELECT 1 FROM schema_migrations WHERE name = '015_metrics.sql'`,
    );
    if (!migrated.length)
      throw new Error(
        'Run the migrations first (npm run db:migrate): the demo data needs 015_metrics.sql.',
      );
    await client.query(
      `CREATE TABLE demo_seed_rows (tbl TEXT NOT NULL, id BIGINT NOT NULL, PRIMARY KEY (tbl, id));
       ALTER TABLE demo_seed_rows ENABLE ROW LEVEL SECURITY;`,
    );
    const counts = {
      ...(await seedDemo(client, customerEmail)),
      ...((await hasMigration(client, '016_quotes.sql')) ? await seedQuotes(client) : {}),
    };
    await client.query('COMMIT');
    console.log('Added', counts);
    console.log(`Portal history for ${customerEmail} is on the "Doe Residence" account.`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await closePool();
}
