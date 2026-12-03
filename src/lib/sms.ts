// Text messages through Twilio's REST API (no SDK). Without TWILIO_* set, as in development
// and tests, texts are printed to the server log and kept in `smsOutbox`.
// A Twilio trial account can only text numbers verified in its console.

import { config } from '../config.js';

export interface Sms {
  to: string;
  body: string;
}

export const smsOutbox: Sms[] = [];

export function smsConfigured(): boolean {
  return Boolean(config.TWILIO_ACCOUNT_SID && config.TWILIO_AUTH_TOKEN && config.TWILIO_FROM);
}

/**
 * A phone number in E.164 (+15551234567), or null if it can't be one. Ten-digit numbers
 * are taken as US numbers.
 */
export function toE164(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+')) return digits.length >= 8 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

export async function sendSms(sms: Sms): Promise<void> {
  if (!smsConfigured()) {
    smsOutbox.push(sms);
    if (config.NODE_ENV !== 'test') {
      console.log(`[text not sent: TWILIO_* unset]\nTo: ${sms.to}\n${sms.body}\n`);
    }
    return;
  }
  const sid = config.TWILIO_ACCOUNT_SID!;
  const auth = Buffer.from(`${sid}:${config.TWILIO_AUTH_TOKEN}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ To: sms.to, From: config.TWILIO_FROM!, Body: sms.body }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`Twilio ${res.status}: ${body.message ?? 'request failed'}`);
  }
}
