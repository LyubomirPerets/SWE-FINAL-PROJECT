import type { Request } from 'express';
import rateLimit, { ipKeyGenerator, type Options } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { config } from '../config.js';
import { getValkey } from '../lib/valkey.js';

const isTest = process.env.NODE_ENV === 'test';
const MINUTE = 60 * 1000;

// Each limiter needs its own prefix, or they would share one counter.
// No Valkey store in tests, so importing createApp() never opens a connection.
const valkeyStore = (prefix: string) =>
  isTest
    ? undefined
    : new RedisStore({
        prefix,
        sendCommand: (command: string, ...args: string[]) => {
          const valkey = getValkey();
          // While Valkey is down, ioredis would hold the command until it reconnects, stalling
          // the request for seconds. Fail fast instead so passOnStoreError lets it through.
          if (valkey.status === 'reconnecting' || valkey.status === 'end') {
            return Promise.reject(new Error('Valkey is unavailable'));
          }
          return valkey.call(command, ...args) as Promise<RedisReply>;
        },
      });

/**
 * The client's IP address. Behind Cloudflare (Render), X-Forwarded-For holds Cloudflare's
 * address too, so the real one comes from the header Cloudflare sets and overwrites.
 * IPv6 addresses are grouped by /56, since one household gets a whole block.
 */
export function clientIp(req: Request): string {
  const header = config.CLIENT_IP_HEADER && req.get(config.CLIENT_IP_HEADER);
  return ipKeyGenerator(header || req.ip || 'unknown');
}

/** The email in a login or reset request, so limits can follow the account, not the network. */
const emailKey = (req: Request) => {
  const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : clientIp(req);
};

const createLimiter = (prefix: string, options: Partial<Options>) =>
  rateLimit({
    windowMs: 15 * MINUTE,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later' },
    skip: () => isTest,
    store: valkeyStore(prefix),
    keyGenerator: clientIp,
    passOnStoreError: true, // if Valkey is down, let requests through instead of returning 500
    ...options,
  });

export const apiLimiter = createLimiter('rl:api:', { limit: 300 });

// Logins: brute force is stopped per account. 10 wrong passwords for one email lock that
// email for 15 minutes, wherever they come from. The per-IP limit is high, so a classroom
// on one Wi-Fi network can all sign in, and only catches one address trying many accounts.
// Successful logins don't count.
export const loginAccountLimiter = createLimiter('rl:login-email:', {
  limit: 10,
  keyGenerator: emailKey,
  skipSuccessfulRequests: true,
  message: { error: 'Too many failed attempts for this email. Try again in 15 minutes.' },
});

/** After a password reset, the old failed attempts shouldn't keep the owner locked out. */
export async function clearLoginLockout(email: string): Promise<void> {
  try {
    await loginAccountLimiter.resetKey(email.trim().toLowerCase());
  } catch (err) {
    console.error('Could not clear the login lockout:', err);
  }
}

export const loginIpLimiter = createLimiter('rl:login-ip:', {
  limit: 50,
  skipSuccessfulRequests: true,
});

export const signupLimiter = createLimiter('rl:signup:', { limit: 30, windowMs: 60 * MINUTE });

// Emails we send on request: a few per address per hour, so nobody can flood an inbox.
export const emailAccountLimiter = createLimiter('rl:email-addr:', {
  limit: 5,
  windowMs: 60 * MINUTE,
  keyGenerator: emailKey,
});
export const emailIpLimiter = createLimiter('rl:email-ip:', { limit: 20, windowMs: 60 * MINUTE });
