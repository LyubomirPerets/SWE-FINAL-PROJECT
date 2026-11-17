import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { errorHandler, notFound } from './middleware/error.js';
import { authRouter } from './modules/users/user.routes.js';
import { customersRouter } from './modules/customers/customers.routes.js';
import { jobsRouter } from './modules/jobs/jobs.routes.js';
import { accountsRouter } from './modules/accounts/accounts.routes.js';
import { contactsRouter } from './modules/contacts/contacts.routes.js';
import { servicesRouter } from './modules/services/services.routes.js';
import { filesRouter } from './modules/files/files.routes.js';
import { interactionsRouter } from './modules/interactions/interactions.routes.js';
import { apiLimiter, authLimiter } from './middleware/rateLimit.js';

const PgStore = connectPgSimple(session);

export function createApp(): express.Express {
  const app = express();
  const isProd = config.NODE_ENV === 'production';

  if (isProd) app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));

  app.use('/api', apiLimiter);
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/signup', authLimiter);

  app.use(
    session({
      store: new PgStore({ pool, tableName: 'session' }),
      secret: config.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProd,
        maxAge: 1000 * 60 * 60 * 24 * 7,
      },
    }),
  );

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/jobs', jobsRouter);
  app.use('/api/accounts', accountsRouter);
  app.use('/api/contacts', contactsRouter);
  app.use('/api/services', servicesRouter);
  app.use('/api/files', filesRouter);
  app.use('/api/interactions', interactionsRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
