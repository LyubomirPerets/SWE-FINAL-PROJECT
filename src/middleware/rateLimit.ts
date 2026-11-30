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
