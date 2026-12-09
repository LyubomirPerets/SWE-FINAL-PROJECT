import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { config } from '../config.js';

function sslOptions(): pg.PoolConfig['ssl'] {
  switch (config.DATABASE_SSL) {
    case 'disable':
      return false;
    case 'require':
      return { rejectUnauthorized: false };
    case 'verify':
      if (!config.DATABASE_CA_CERT) {
        throw new Error('DATABASE_SSL=verify needs DATABASE_CA_CERT (path to the CA certificate)');
      }
      try {
        return { rejectUnauthorized: true, ca: readFileSync(config.DATABASE_CA_CERT, 'utf8') };
      } catch {
        throw new Error(
          `Can't read DATABASE_CA_CERT at ${config.DATABASE_CA_CERT}. Upload the database's CA ` +
            'certificate there, or set DATABASE_SSL=require to skip the certificate check.',
        );
      }
  }
}

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: sslOptions(),
  max: config.DB_POOL_MAX,
  // Fail fast instead of hanging when the database is unreachable.
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
});

pool.on('error', (err) => {
  console.error('Unexpected Postgres pool error', err);
});

// ---- Companies ----
// Each signed-in request runs "inside" its user's company (src/middleware/tenant.ts).
// Every connection handed out during it is switched to the lyra_app role with
// app.company_id set, so Row Level Security only shows that company's rows (migration
// 020). Outside a company (sign-in, webhooks, the daily run, scripts) the connection is
// the table owner and sees every company.

const companyStore = new AsyncLocalStorage<number>();

/** The company of the current request, if it has one. */
export const currentCompanyId = (): number | undefined => companyStore.getStore();

/** Runs `fn` (and everything it awaits) inside a company. */
export function runInCompany<T>(companyId: number, fn: () => T): T {
  if (!Number.isSafeInteger(companyId) || companyId <= 0) {
    throw new Error(`Invalid company id: ${companyId}`);
  }
  return companyStore.run(companyId, fn);
}

/** Runs `fn` as the table owner, across all companies: for provisioning and system jobs. */
export const runAsSystem = <T>(fn: () => T): T => companyStore.exit(fn);

// What each pooled connection is currently set to: '' for the owner, else the company id.
const connectionScope = new WeakMap<pg.PoolClient, string>();

const rawConnect = pool.connect.bind(pool) as () => Promise<pg.PoolClient>;

async function scopedClient(): Promise<pg.PoolClient> {
  const client = await rawConnect();
  const companyId = companyStore.getStore();
  const scope = companyId === undefined ? '' : String(companyId);
  if (connectionScope.get(client) !== scope) {
    try {
      // companyId is a checked integer (runInCompany), so it's safe to inline.
      await client.query(
        scope === ''
          ? "RESET ROLE; SELECT set_config('app.company_id', '', false)"
          : `SET ROLE lyra_app; SELECT set_config('app.company_id', '${scope}', false)`,
      );
    } catch (err) {
      client.release(err as Error);
      throw err;
    }
    connectionScope.set(client, scope);
  }
  return client;
}

type Callback = (err: Error | null, result?: unknown) => void;

pool.connect = ((
  cb?: (err: Error | undefined, client?: pg.PoolClient, done?: () => void) => void,
) => {
  const p = scopedClient();
  if (!cb) return p;
  p.then(
    (client) => cb(undefined, client, () => client.release()),
    (err: Error) => cb(err),
  );
  return undefined;
}) as typeof pool.connect;

pool.query = ((...args: unknown[]) => {
  const cb = typeof args[args.length - 1] === 'function' ? (args.pop() as Callback) : undefined;
  const p = (async () => {
    const client = await scopedClient();
    try {
      return await (client.query as (...a: unknown[]) => Promise<unknown>)(...args);
    } finally {
      client.release();
    }
  })();
  if (!cb) return p;
  p.then(
    (result) => cb(null, result),
    (err: Error) => cb(err),
  );
  return undefined;
}) as typeof pool.query;

export async function closePool(): Promise<void> {
  await pool.end();
}
