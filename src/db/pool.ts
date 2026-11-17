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

export async function closePool(): Promise<void> {
  await pool.end();
}
