// Email verification, password reset, the breached-password check, and client IPs.
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { closePool, pool } from '../src/db/pool.js';
import { outbox } from '../src/lib/mailer.js';
import { clientIp } from '../src/middleware/rateLimit.js';

const app = createApp();
const jane = { email: 'jane@example.com', password: 'supersecret1', name: 'Jane Doe' };

/**
 * The token in the newest email linking to `path`, e.g. /verify-email?token=...
 * Waits for it, since emails are sent in the background after the response.
 */
async function linkToken(path: string): Promise<string> {
  const pattern = new RegExp(`${path}\\?token=([\\w-]+)`);
  for (let i = 0; i < 100; i++) {
    const match = [...outbox]
      .reverse()
      .find((m) => pattern.test(m.text))
      ?.text.match(pattern);
    if (match) return match[1]!;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`No ${path} link in the outbox`);
}

/** Waits for emails sent in the background after the response. */
const settle = () => new Promise((r) => setTimeout(r, 50));

async function signUp() {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/signup').send(jane);
  expect(res.status).toBe(201);
  await settle();
  return { agent, user: res.body.user };
}

beforeEach(async () => {
  await pool.query('TRUNCATE users, "session" RESTART IDENTITY CASCADE');
  outbox.length = 0;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await closePool();
});

describe('email verification', () => {
  it('sends a link on signup that verifies the email once', async () => {
    const { agent, user } = await signUp();
    expect(user.emailVerified).toBe(false);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ to: jane.email, subject: 'Confirm your email for Lyra' });
    expect(outbox[0]!.text).toContain(`${config.APP_URL}/verify-email?token=`);

    const token = await linkToken('/verify-email');
    const res = await request(app).post('/api/auth/verify-email').send({ token });
    expect(res.status).toBe(200);
    expect(res.body.user.emailVerified).toBe(true);
    expect((await agent.get('/api/auth/me')).body.user.emailVerified).toBe(true);

    const again = await request(app).post('/api/auth/verify-email').send({ token });
    expect(again.status).toBe(400);
  });

  it('rejects an unknown or expired token', async () => {
    await signUp();
    const token = await linkToken('/verify-email');
    await pool.query(`UPDATE auth_tokens SET expires_at = now() - interval '1 minute'`);
    expect((await request(app).post('/api/auth/verify-email').send({ token })).status).toBe(400);
    expect(
      (await request(app).post('/api/auth/verify-email').send({ token: 'made-up' })).status,
    ).toBe(400);
  });

  it('resends a fresh link, and the old one stops working', async () => {
    const { agent } = await signUp();
    const first = await linkToken('/verify-email');
    expect((await agent.post('/api/auth/resend-verification')).status).toBe(204);
    const second = await linkToken('/verify-email');
    expect(second).not.toBe(first);
    expect((await request(app).post('/api/auth/verify-email').send({ token: first })).status).toBe(
      400,
    );
    expect((await request(app).post('/api/auth/verify-email').send({ token: second })).status).toBe(
      200,
    );
  });

  it('needs a login to resend', async () => {
    expect((await request(app).post('/api/auth/resend-verification')).status).toBe(401);
  });
});

describe('password reset', () => {
  it('answers the same whether or not the email has an account', async () => {
    await signUp();
    outbox.length = 0;
    const known = await request(app).post('/api/auth/forgot-password').send({ email: jane.email });
    const unknown = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'ghost@example.com' });
    await linkToken('/reset-password');
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual(known.body);
    expect(outbox.map((m) => m.to)).toEqual([jane.email]);
  });

  it('sets a new password, signs out every session, and works only once', async () => {
    const { agent } = await signUp();
    await request(app).post('/api/auth/forgot-password').send({ email: 'JANE@example.com' });
    await settle();
    const token = await linkToken('/reset-password');

    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'a-brand-new-password' });
    expect(res.status).toBe(204);

    expect((await agent.get('/api/auth/me')).status).toBe(401);
    const oldLogin = await request(app).post('/api/auth/login').send(jane);
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: jane.email, password: 'a-brand-new-password' });
    expect(newLogin.status).toBe(200);
    // The reset link came to their inbox, which proves the address too.
    expect(newLogin.body.user.emailVerified).toBe(true);

    const reused = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'yet-another-password' });
    expect(reused.status).toBe(400);
  });

  it('applies the password rules, and a rejected password keeps the link usable', async () => {
    await signUp();
    await request(app).post('/api/auth/forgot-password').send({ email: jane.email });
    await settle();
    const token = await linkToken('/reset-password');
    const short = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'short' });
    expect(short.status).toBe(400);
    expect(short.body.details.password).toBeDefined();
    const ok = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'long-enough-now' });
    expect(ok.status).toBe(204);
  });

  it('does not accept a verification token as a reset token', async () => {
    await signUp();
    const token = await linkToken('/verify-email');
    const res = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'a-brand-new-password' });
    expect(res.status).toBe(400);
  });
});

describe('breached passwords', () => {
  // SHA-1 of "supersecret1" starts with these 5 characters; the rest is the suffix.
  const pwned = (body: string) =>
    vi.fn(async (url: string) => {
      expect(url).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/);
      return new Response(body);
    });

  beforeEach(() => {
    config.PASSWORD_BREACH_CHECK = true;
  });
  afterEach(() => {
    config.PASSWORD_BREACH_CHECK = false;
  });

  it('rejects a password found in a breach, sending only the hash prefix', async () => {
    const { createHash } = await import('node:crypto');
    const hash = createHash('sha1').update(jane.password).digest('hex').toUpperCase();
    const fetch = pwned(`0000000000000000000000000000000000A:0\n${hash.slice(5)}:42\n`);
    vi.stubGlobal('fetch', fetch);

    const res = await request(app).post('/api/auth/signup').send(jane);
    expect(res.status).toBe(400);
    expect(res.body.details.password[0]).toMatch(/data breach/);
    expect(fetch).toHaveBeenCalledWith(
      `https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`,
      expect.anything(),
    );
  });

  it('allows a password that is not in the list, or when the service is down', async () => {
    vi.stubGlobal('fetch', pwned('0000000000000000000000000000000000A:3\n'));
    expect((await request(app).post('/api/auth/signup').send(jane)).status).toBe(201);

    await pool.query('TRUNCATE users, "session" RESTART IDENTITY CASCADE');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    expect((await request(app).post('/api/auth/signup').send(jane)).status).toBe(201);
  });
});

describe('client IP for rate limits', () => {
  const ipApp = () => {
    const a = express();
    a.set('trust proxy', 1);
    a.get('/ip', (req, res) => res.send(clientIp(req)));
    return a;
  };
  afterEach(() => {
    config.CLIENT_IP_HEADER = undefined;
  });

  it('uses the proxy header when one is configured', async () => {
    config.CLIENT_IP_HEADER = 'cf-connecting-ip';
    const res = await request(ipApp())
      .get('/ip')
      .set('cf-connecting-ip', '203.0.113.7')
      .set('x-forwarded-for', '203.0.113.7, 172.68.1.1');
    expect(res.text).toBe('203.0.113.7');
  });

  it('falls back to the request IP without one', async () => {
    const res = await request(ipApp())
      .get('/ip')
      .set('cf-connecting-ip', '203.0.113.7')
      .set('x-forwarded-for', '198.51.100.4');
    expect(res.text).toBe('198.51.100.4');
  });

  it('groups IPv6 addresses by network', async () => {
    config.CLIENT_IP_HEADER = 'cf-connecting-ip';
    const a = await request(ipApp()).get('/ip').set('cf-connecting-ip', '2001:db8:1:1::1');
    const b = await request(ipApp()).get('/ip').set('cf-connecting-ip', '2001:db8:1:2::9');
    expect(a.text).toBe(b.text);
  });
});
