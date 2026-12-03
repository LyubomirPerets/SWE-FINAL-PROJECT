import { afterEach, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { transportOptions } from '../src/lib/mailer.js';

const saved = { ...config };
afterEach(() => {
  Object.assign(config, {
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
