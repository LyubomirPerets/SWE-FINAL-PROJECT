// Sends the app's email: through SMTP_HOST when it's set (e.g. Brevo), otherwise through
// Gmail (SMTP_USER + an app password in SMTP_PASS). Without a login, as in development and
// tests, each email is printed to the server log and kept in `outbox`, so links still work
// locally and tests can read them.

import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

/** Emails "sent" while SMTP isn't configured. Tests read and clear it. */
export const outbox: Mail[] = [];

let transport: Transporter | undefined;

export function mailConfigured(): boolean {
  return Boolean(config.SMTP_USER && config.SMTP_PASS);
}

export async function sendMail(mail: Mail): Promise<void> {
  if (!mailConfigured()) {
    outbox.push(mail);
    if (config.NODE_ENV !== 'test') {
      console.log(
        `[email not sent: SMTP_USER/SMTP_PASS unset]\nTo: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}\n`,
      );
    }
    return;
  }
  transport ??= nodemailer.createTransport(transportOptions());
  await transport.sendMail({ from: `Lyra <${config.MAIL_FROM ?? config.SMTP_USER}>`, ...mail });
}

export function transportOptions() {
  const auth = { user: config.SMTP_USER, pass: config.SMTP_PASS };
  if (!config.SMTP_HOST) return { service: 'gmail', auth };
  // Port 465 speaks TLS from the start; 587 upgrades with STARTTLS, which we require.
  const secure = config.SMTP_PORT === 465;
  return { host: config.SMTP_HOST, port: config.SMTP_PORT, secure, requireTLS: !secure, auth };
}
