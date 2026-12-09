import 'dotenv/config';
import { z } from 'zod';

// Empty values (e.g. `AWS_REGION=` in .env) count as unset.
const optionalString = z.preprocess((v) => (v === '' ? undefined : v), z.string().optional());
// "true"/"false" (or 1/0), unset means "use the default for this NODE_ENV".
const optionalBool = z.preprocess(
  (v) =>
    v === '' || v === undefined ? undefined : ['true', '1'].includes(String(v).toLowerCase()),
  z.boolean().optional(),
);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  TEST_DATABASE_URL: z.string().optional(),
  // Encryption for the database connection:
  //   disable: plain TCP (local Docker Postgres)
  //   require: encrypted, certificate not checked
  //   verify:  encrypted and the server certificate is checked against DATABASE_CA_CERT
  // Unset: verify if DATABASE_CA_CERT is set, disable for localhost, otherwise require.
  DATABASE_SSL: z.enum(['disable', 'require', 'verify']).optional(),
  // Path to the database's CA certificate (Supabase: Database settings > SSL > Download).
  DATABASE_CA_CERT: optionalString,
  // Max connections this server keeps open. Supabase's session pooler has a small limit.
  DB_POOL_MAX: z.coerce.number().int().positive().default(10),
  SESSION_SECRET: z.string().min(16, 'SESSION_SECRET must be at least 16 characters'),
  // Session cookie is HTTPS-only. Default: on in production. Turn off only to try a
  // production build over plain http://localhost.
  COOKIE_SECURE: optionalBool,
  // Whether anyone can create an account at /signup. Default: off in production.
  SIGNUP_ENABLED: optionalBool,
  // How many proxies (load balancer, CDN) sit in front of the server. Default: 1 in production.
  TRUST_PROXY: z.coerce.number().int().min(0).optional(),
  // Folder with the built frontend (npm run build:frontend). Served when it exists.
  FRONTEND_DIR: optionalString,
  // S3 file storage. Optional: the app runs without them, and only S3 features need them.
  AWS_REGION: optionalString,
  S3_BUCKET: optionalString,
  AWS_ACCESS_KEY_ID: optionalString,
  REDIS_URL: z.string().default('redis://localhost:6379'),
  // A header the proxy in front of the app sets to the real client IP, and overwrites if a
  // client sends it. On Render that's Cloudflare's cf-connecting-ip. Unset: use req.ip.
  CLIENT_IP_HEADER: optionalString,
  // Where the app is reached, for links in emails. Render sets RENDER_EXTERNAL_URL itself.
  APP_URL: optionalString,
  RENDER_EXTERNAL_URL: optionalString,
  // The mail server that sends the app's email. Unset: emails are printed to the server
  // log instead (development). With only SMTP_USER/SMTP_PASS, that's Gmail (an address and
  // an app password). For another service such as Brevo, also set SMTP_HOST (and SMTP_PORT,
  // default 587), and MAIL_FROM when the login isn't the address emails should come from.
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  MAIL_FROM: optionalString,
  // Brevo's HTTP API key. When set, email goes through Brevo's API over HTTPS instead of
  // SMTP: Render's free plan blocks outgoing SMTP. Needs MAIL_FROM (a sender verified in Brevo).
  BREVO_API_KEY: optionalString,
  // Check new passwords against Have I Been Pwned. Default: on, except in tests.
  PASSWORD_BREACH_CHECK: optionalBool,
  // Stripe test-mode keys, for paying invoices. Unset: invoices can't be paid online.
  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  // Twilio, for text reminders. Unset: reminders go by email only.
  TWILIO_ACCOUNT_SID: optionalString,
  TWILIO_AUTH_TOKEN: optionalString,
  TWILIO_FROM: optionalString,
  // The business's time zone, for times in reminders (the server runs in UTC).
  BUSINESS_TIME_ZONE: z.string().default('America/New_York'),
  // Shared secret for POST /api/reminders/run, which a scheduled job calls once a day.
  CRON_SECRET: optionalString,
  AWS_SECRET_ACCESS_KEY: optionalString,
});

const parsed = envSchema.safeParse({
  ...process.env,
  SESSION_SECRET:
    process.env.SESSION_SECRET ??
    (process.env.NODE_ENV === 'test' ? 'test-secret-test-secret' : undefined),
  DATABASE_URL:
    process.env.NODE_ENV === 'test'
      ? (process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL)
      : process.env.DATABASE_URL,
});

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;
const isProduction = env.NODE_ENV === 'production';

function isLocalDatabase(url: string): boolean {
  try {
    return ['localhost', '127.0.0.1', '::1', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

export const config = {
  ...env,
  isProduction,
  DATABASE_SSL:
    env.DATABASE_SSL ??
    (env.DATABASE_CA_CERT ? 'verify' : isLocalDatabase(env.DATABASE_URL) ? 'disable' : 'require'),
  COOKIE_SECURE: env.COOKIE_SECURE ?? isProduction,
  SIGNUP_ENABLED: env.SIGNUP_ENABLED ?? !isProduction,
  TRUST_PROXY: env.TRUST_PROXY ?? (isProduction ? 1 : 0),
  APP_URL: (env.APP_URL ?? env.RENDER_EXTERNAL_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  PASSWORD_BREACH_CHECK: env.PASSWORD_BREACH_CHECK ?? env.NODE_ENV !== 'test',
};

// Settings that are fine for development but unsafe in production.
if (isProduction) {
  const problems: string[] = [];
  if (env.SESSION_SECRET.length < 32 || env.SESSION_SECRET.startsWith('change-me')) {
    problems.push('SESSION_SECRET must be a random value of at least 32 characters.');
  }
  if (config.DATABASE_SSL === 'disable' && !isLocalDatabase(env.DATABASE_URL)) {
    problems.push('DATABASE_SSL=disable sends the database password unencrypted.');
  }
  if (problems.length > 0) {
    console.error(`Refusing to start in production:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
}
