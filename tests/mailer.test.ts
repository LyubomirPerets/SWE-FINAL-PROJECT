import { afterEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { outbox, sendMail, transportOptions } from '../src/lib/mailer.js';

const saved = { ...config };
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(config, {
    BREVO_API_KEY: saved.BREVO_API_KEY,
    MAIL_FROM: saved.MAIL_FROM,
    SMTP_HOST: saved.SMTP_HOST,
    SMTP_PORT: saved.SMTP_PORT,
    SMTP_USER: saved.SMTP_USER,
    SMTP_PASS: saved.SMTP_PASS,
  });
});

describe('mail transport', () => {
  it('uses Gmail when no host is set', () => {
    Object.assign(config, { SMTP_HOST: undefined, SMTP_USER: 'a@gmail.com', SMTP_PASS: 'pw' });
    expect(transportOptions()).toEqual({
      service: 'gmail',
      auth: { user: 'a@gmail.com', pass: 'pw' },
    });
  });

  it('uses the configured host, requiring STARTTLS on 587', () => {
    Object.assign(config, {
      SMTP_HOST: 'smtp-relay.brevo.com',
      SMTP_PORT: 587,
      SMTP_USER: '8a1b2c001@smtp-brevo.com',
      SMTP_PASS: 'key',
    });
    expect(transportOptions()).toEqual({
      host: 'smtp-relay.brevo.com',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: { user: '8a1b2c001@smtp-brevo.com', pass: 'key' },
    });
  });

  it('uses TLS from the start on 465', () => {
    Object.assign(config, { SMTP_HOST: 'smtp.example.com', SMTP_PORT: 465 });
    expect(transportOptions()).toMatchObject({ port: 465, secure: true, requireTLS: false });
  });
});

describe('Brevo API', () => {
  const mail = { to: 'jane@example.com', subject: 'Hi', text: 'Hello' };

  it('sends through the API when a key is set', async () => {
    Object.assign(config, { BREVO_API_KEY: 'xkeysib-test', MAIL_FROM: 'lyra@example.com' });
    const fetch = vi.fn(async () => new Response('{"messageId":"<1@brevo>"}', { status: 201 }));
    vi.stubGlobal('fetch', fetch);
    const before = outbox.length;

    await sendMail(mail);

    expect(outbox.length).toBe(before);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((init.headers as Record<string, string>)['api-key']).toBe('xkeysib-test');
    expect(JSON.parse(String(init.body))).toEqual({
      sender: { name: 'Lyra', email: 'lyra@example.com' },
      to: [{ email: 'jane@example.com' }],
      subject: 'Hi',
      textContent: 'Hello',
    });
  });

  it('reports a refusal and a missing sender', async () => {
    Object.assign(config, { BREVO_API_KEY: 'bad', MAIL_FROM: 'lyra@example.com' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"code":"unauthorized"}', { status: 401 })),
    );
    await expect(sendMail(mail)).rejects.toThrow(/Brevo refused the email \(401\)/);

    config.MAIL_FROM = undefined;
    await expect(sendMail(mail)).rejects.toThrow(/MAIL_FROM/);
  });
});
