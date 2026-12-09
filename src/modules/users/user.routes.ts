import { config } from '../../config.js';
import { runAsSystem } from '../../db/pool.js';
import { currentCompany } from '../billing/billing.service.js';
import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { clearLoginLockout } from '../../middleware/rateLimit.js';
import { BREACHED_MESSAGE, isBreachedPassword } from '../../lib/passwords.js';
import { consumeToken } from '../../lib/tokens.js';
import { sendPasswordResetEmail, sendVerificationEmail } from './auth.emails.js';
import {
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
  tokenSchema,
} from './user.schema.js';
import {
  EmailTakenError,
  createUser,
  findByEmail,
  findById,
  markEmailVerified,
  resetPassword,
  verifyCredentials,
  type PublicUser,
} from './user.service.js';

export const authRouter = Router();

type Handler = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

// Sign-in, sign-up and password links look people up by email across every company, and
// a new sign-up must not land in the company of whoever was signed in on this browser.
const outsideCompany = (_req: Request, _res: Response, next: NextFunction) => runAsSystem(next);
for (const path of ['/signup', '/login', '/verify-email', '/forgot-password', '/reset-password']) {
  authRouter.use(path, outsideCompany);
}

const breached = (res: Response) =>
  res.status(400).json({ error: BREACHED_MESSAGE, details: { password: [BREACHED_MESSAGE] } });

// Sending email is slow and can fail; neither should change the response, or the timing
// would reveal whether an address has an account.
function sendInBackground(send: Promise<void>) {
  send.catch((err: unknown) => console.error('Email failed:', err));
}

function startSession(
  req: Request,
  user: Pick<PublicUser, 'id' | 'role' | 'companyId'>,
): Promise<void> {
  // Regenerate to prevent session fixation.
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = user.id;
      req.session.role = user.role;
      req.session.companyId = user.companyId;
      req.session.save((saveErr) => (saveErr ? reject(saveErr) : resolve()));
    });
  });
}

authRouter.post(
  '/signup',
  wrap(async (req, res) => {
    // Off by default in production: staff accounts come from `npm run user:create`.
    if (!config.SIGNUP_ENABLED) {
      res
        .status(403)
        .json({ error: 'Sign-up is turned off. Ask a manager to create your account.' });
      return;
    }
    const input = signupSchema.parse(req.body);
    if (await isBreachedPassword(input.password)) return void breached(res);
    try {
      const user = await createUser(input);
      sendInBackground(sendVerificationEmail(user));
      await startSession(req, user);
      res.status(201).json({ user });
    } catch (err) {
      if (err instanceof EmailTakenError) {
        res.status(409).json({ error: err.message });
        return;
      }
      throw err;
    }
  }),
);

authRouter.post(
  '/login',
  wrap(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    const user = await verifyCredentials(email, password);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }
    await startSession(req, user);
    res.json({ user });
  }),
);

authRouter.post('/logout', (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('connect.sid');
    res.status(204).end();
  });
});

authRouter.get(
  '/me',
  requireAuth,
  wrap(async (req, res) => {
    const user = await findById(req.session.userId!);
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    res.json({ user, company: await currentCompany() });
  }),
);

// POST /api/auth/verify-email { token }: the link from the confirmation email.
authRouter.post(
  '/verify-email',
  wrap(async (req, res) => {
    const { token } = tokenSchema.parse(req.body);
    const userId = await consumeToken(token, 'verify_email');
    const user = userId === null ? null : await markEmailVerified(userId);
    if (!user) {
      res.status(400).json({ error: 'This link has expired or was already used.' });
      return;
    }
    res.json({ user });
  }),
);

// POST /api/auth/resend-verification: a fresh confirmation email for the signed-in user.
authRouter.post(
  '/resend-verification',
  requireAuth,
  wrap(async (req, res) => {
    const user = await findById(req.session.userId!);
    if (user && !user.emailVerified) await sendVerificationEmail(user);
    res.status(204).end();
  }),
);

// POST /api/auth/forgot-password { email }: always 202, so it doesn't reveal who has an account.
authRouter.post(
  '/forgot-password',
  wrap(async (req, res) => {
    const { email } = forgotPasswordSchema.parse(req.body);
    const user = await findByEmail(email);
    if (user) sendInBackground(sendPasswordResetEmail(user));
    res.status(202).json({ message: 'If that email has an account, we sent a reset link.' });
  }),
);

// POST /api/auth/reset-password { token, password }: signs the user out everywhere.
authRouter.post(
  '/reset-password',
  wrap(async (req, res) => {
    const { token, password } = resetPasswordSchema.parse(req.body);
    // Check the password before using up the token, so a rejected password can be retried.
    if (await isBreachedPassword(password)) return void breached(res);
    const userId = await consumeToken(token, 'reset_password');
    if (userId === null) {
      res.status(400).json({ error: 'This link has expired or was already used.' });
      return;
    }
    await resetPassword(userId, password);
    const user = await findById(userId);
    if (user) await clearLoginLockout(user.email);
    res.status(204).end();
  }),
);
