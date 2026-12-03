// The two Stripe calls the app needs, over Stripe's REST API with fetch (no SDK), plus
// webhook signature checking. Set STRIPE_SECRET_KEY to a test-mode key (sk_test_...).

import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

export interface CheckoutSession {
  id: string;
  url: string | null;
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  payment_intent: string | null;
  metadata: Record<string, string>;
}

export class StripeError extends Error {}

export const stripeConfigured = () => Boolean(config.STRIPE_SECRET_KEY);

async function stripe<T>(
  path: string,
  init: { method?: string; form?: Record<string, string>; idempotencyKey?: string } = {},
): Promise<T> {
  if (!config.STRIPE_SECRET_KEY) throw new StripeError('Online payments aren’t set up.');
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: init.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${config.STRIPE_SECRET_KEY}`,
      ...(init.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(init.idempotencyKey ? { 'Idempotency-Key': init.idempotencyKey } : {}),
    },
    body: init.form ? new URLSearchParams(init.form).toString() : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) {
    console.error('Stripe error:', res.status, body.error?.message);
    throw new StripeError('The payment service didn’t respond. Try again in a minute.');
  }
  return body;
}

/** A hosted Stripe Checkout page for one invoice. */
export function createCheckoutSession(input: {
  invoiceId: number;
  amountCents: number;
  description: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
  /** Same key, same session: a double click doesn't create two. */
  idempotencyKey: string;
}): Promise<CheckoutSession> {
  return stripe<CheckoutSession>('checkout/sessions', {
    method: 'POST',
    idempotencyKey: input.idempotencyKey,
    form: {
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(input.amountCents),
      'line_items[0][price_data][product_data][name]': input.description,
      customer_email: input.customerEmail,
      client_reference_id: String(input.invoiceId),
      'metadata[invoice_id]': String(input.invoiceId),
      'payment_intent_data[metadata][invoice_id]': String(input.invoiceId),
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
    },
  });
}

export function getCheckoutSession(id: string): Promise<CheckoutSession> {
  return stripe<CheckoutSession>(`checkout/sessions/${encodeURIComponent(id)}`);
}

/**
 * Checks a webhook's Stripe-Signature header against the raw body: an HMAC-SHA256 of
 * "timestamp.body" with the endpoint's signing secret, at most 5 minutes old.
 */
export function verifyWebhookSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  now = Date.now(),
): boolean {
  if (!header) return false;
  const parts = header.split(',').map((p) => p.split('=') as [string, string]);
  const timestamp = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(timestamp) || signatures.length === 0) return false;
  if (Math.abs(now / 1000 - timestamp) > 300) return false;
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody.toString('utf8')}`)
    .digest();
  return signatures.some((sig) => {
    const given = Buffer.from(sig, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
