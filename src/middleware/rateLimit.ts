import rateLimit from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { getValkey } from '../lib/valkey.js';

const tooMany = { error: 'Too many requests, please try again later' };
const isTest = process.env.NODE_ENV === 'test';
const skipInTests = () => isTest;

// Each limiter needs its own prefix, or the two would share one counter.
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

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: tooMany,
  skip: skipInTests,
  store: valkeyStore('rl:api:'),
  passOnStoreError: true, // if Valkey is down, let requests through instead of returning 500
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: tooMany,
  skip: skipInTests,
  store: valkeyStore('rl:auth:'),
  passOnStoreError: true,
});
import rateLimit, { type Options } from 'express-rate-limit';

const createLimiter = (options: Partial<Options>) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later' },
    skip: () => process.env.NODE_ENV === 'test',
    ...options,
  });

export const apiLimiter = createLimiter({ limit: 300 });
export const authLimiter = createLimiter({ limit: 10, skipSuccessfulRequests: true });
