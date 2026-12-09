import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { errorHandler, notFound } from './middleware/error.js';
import { tenantContext } from './middleware/tenant.js';
import { authRouter } from './modules/users/user.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { customersRouter } from './modules/customers/customers.routes.js';
import { jobsRouter } from './modules/jobs/jobs.routes.js';
import { accountsRouter } from './modules/accounts/accounts.routes.js';
import { contactsRouter } from './modules/contacts/contacts.routes.js';
import { servicesRouter } from './modules/services/services.routes.js';
import { filesRouter } from './modules/files/files.routes.js';
import { interactionsRouter } from './modules/interactions/interactions.routes.js';
import { invoicesRouter, stripeWebhook } from './modules/invoices/invoices.routes.js';
import { portalRouter } from './modules/portal/portal.routes.js';
import { remindersRouter } from './modules/reminders/reminders.routes.js';
import { requestsRouter } from './modules/requests/requests.routes.js';
import { metricsRouter } from './modules/metrics/metrics.routes.js';
import { exportsRouter } from './modules/exports/exports.routes.js';
import { historyRouter } from './modules/history/history.routes.js';
import { importRouter } from './modules/import/import.routes.js';
import { messagesRouter } from './modules/messages/messages.routes.js';
import { quotesRouter } from './modules/quotes/quotes.routes.js';
import { billingRouter } from './modules/billing/billing.routes.js';
import {
  apiLimiter,
  emailAccountLimiter,
  emailIpLimiter,
  loginAccountLimiter,
  loginIpLimiter,
  signupLimiter,
} from './middleware/rateLimit.js';

const PgStore = connectPgSimple(session);

// The built frontend (npm run build:frontend). From src/ or dist/, it's ../frontend/dist.
const frontendDir =
  config.FRONTEND_DIR ??
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'frontend', 'dist');

export function createApp(): express.Express {
  const app = express();
  // Behind a load balancer, trust its X-Forwarded-* headers so secure cookies and
  // per-client rate limits work.
  if (config.TRUST_PROXY > 0) app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');
  app.use(helmet());

  // Serve the React app from the same origin as the API, so cookies work without CORS.
  // Hashed files under /assets never change, so browsers can cache them for a year.
  const serveFrontend = existsSync(path.join(frontendDir, 'index.html'));
  if (serveFrontend) {
    app.use(
      '/assets',
      express.static(path.join(frontendDir, 'assets'), { immutable: true, maxAge: '1y' }),
    );
    app.use(express.static(frontendDir, { index: false, maxAge: '1h' }));
  }

  // Stripe signs the exact bytes it sends, so its webhook needs the raw body, before JSON.
  app.post(
    '/api/stripe/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req, res, next) => {
      stripeWebhook(req, res).catch(next);
    },
  );

  // A CSV import sends up to 2,000 rows at once; everything else is small.
  app.use('/api/import', express.json({ limit: '2mb' }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api', apiLimiter);
  app.use('/api/auth/login', loginIpLimiter, loginAccountLimiter);
  app.use('/api/auth/signup', signupLimiter);
  app.use('/api/auth/forgot-password', emailIpLimiter, emailAccountLimiter);
  app.use('/api/auth/resend-verification', emailIpLimiter);

  // Sessions only matter for the API; static files skip the session lookup.
  app.use(
    '/api',
    session({
      store: new PgStore({ pool, tableName: 'session' }),
      secret: config.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.COOKIE_SECURE,
        maxAge: 1000 * 60 * 60 * 24 * 7,
      },
    }),
  );
  // A signed-in request only sees its own company's data from here on.
  app.use('/api', tenantContext);

  // Liveness: the process is up.
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  // Readiness: the database answers too. Point your host's health check here.
  app.get('/health/ready', (_req, res) => {
    pool.query('SELECT 1').then(
      () => res.json({ status: 'ok', database: 'ok' }),
      () => res.status(503).json({ status: 'error', database: 'unreachable' }),
    );
  });

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/accounts', accountsRouter);
  app.use('/api/contacts', contactsRouter);
  app.use('/api/services', servicesRouter);
  app.use('/api/files', filesRouter);
  app.use('/api/interactions', interactionsRouter);
  app.use('/api/portal', portalRouter);
  app.use('/api/service-requests', requestsRouter);
  app.use('/api/invoices', invoicesRouter);
  app.use('/api/reminders', remindersRouter);
  app.use('/api/metrics', metricsRouter);
  app.use('/api/exports', exportsRouter);
  app.use('/api/quotes', quotesRouter);
  app.use('/api/history', historyRouter);
  app.use('/api/messages', messagesRouter);
  app.use('/api/import', importRouter);
  app.use('/api/billing', billingRouter);

  // Any other page (e.g. /accounts/3 after a refresh) is a React route: send index.html.
  // Unknown /api paths still get a JSON 404.
  if (serveFrontend) {
    app.get(/^(?!\/api(\/|$)).*/, (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(frontendDir, 'index.html'));
    });
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
