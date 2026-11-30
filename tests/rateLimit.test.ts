import express from 'express';
import request from 'supertest';
import rateLimit from 'express-rate-limit';
import { Redis } from 'ioredis';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { afterAll, beforeEach, describe, it, expect } from 'vitest';

function makeApp(limit: number) {
  const app = express();
  app.use(
    rateLimit({
      windowMs: 60_000,
      limit,
      message: { error: 'Too many requests, please try again later' },
    }),
  );
  app.get('/ping', (_req, res) => res.json({ ok: true }));
  return app;
}

describe('rate limiter', () => {
  it('allows requests under the limit', async () => {
    const app = makeApp(3);
    for (let i = 0; i < 3; i++) {
      await request(app).get('/ping').expect(200);
    }
  });

  it('returns 429 with a JSON error once the limit is exceeded', async () => {
    const app = makeApp(3);
    for (let i = 0; i < 3; i++) await request(app).get('/ping');
    const res = await request(app).get('/ping');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: 'Too many requests, please try again later' });
  });

  it('only counts failed requests when skipSuccessfulRequests is on', async () => {
    const app = express();
    app.use(
      rateLimit({
        windowMs: 60_000,
        limit: 2,
        skipSuccessfulRequests: true,
        message: { error: 'Too many requests, please try again later' },
      }),
    );
    app.get('/ok', (_req, res) => res.json({ ok: true }));
    app.get('/fail', (_req, res) => res.status(401).json({ error: 'bad' }));

    for (let i = 0; i < 5; i++) await request(app).get('/ok').expect(200);
    await request(app).get('/fail').expect(401);
    await request(app).get('/fail').expect(401);
    await request(app).get('/fail').expect(429);
  });
});

// Needs Valkey running (`docker compose up -d`). Uses logical DB 1 so it never touches dev data in DB 0.
describe('rate limiter (Valkey store)', () => {
  const client = new Redis(process.env.REDIS_TEST_URL ?? 'redis://localhost:6379/1', {
    maxRetriesPerRequest: 1,
  });

  beforeEach(async () => {
    await client.flushdb();
  });

  afterAll(async () => {
    await client.quit();
  });

  function makeValkeyApp(limit: number) {
    const app = express();
    app.use(
      rateLimit({
        windowMs: 60_000,
        limit,
        message: { error: 'Too many requests, please try again later' },
        store: new RedisStore({
          prefix: 'rl:test:',
          sendCommand: (command: string, ...args: string[]) =>
            client.call(command, ...args) as Promise<RedisReply>,
        }),
      }),
    );
    app.get('/ping', (_req, res) => res.json({ ok: true }));
    return app;
  }

  it('shares one count across separate app instances', async () => {
    const a = makeValkeyApp(3);
    const b = makeValkeyApp(3);
    await request(a).get('/ping').expect(200);
    await request(a).get('/ping').expect(200);
    await request(b).get('/ping').expect(200);
    // Only possible if the count lives in Valkey: the in-memory store gives each app its own counter.
    const res = await request(b).get('/ping');
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: 'Too many requests, please try again later' });
  });

  it('stores the counter in Valkey with an expiry', async () => {
    await request(makeValkeyApp(3)).get('/ping').expect(200);
    const keys = await client.keys('rl:test:*');
    expect(keys).toHaveLength(1);
    const ttl = await client.pttl(keys[0]!);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });
});
