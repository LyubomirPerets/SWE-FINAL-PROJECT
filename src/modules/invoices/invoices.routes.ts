import { Router, type Request, type Response } from 'express';
import { config } from '../../config.js';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import {
  StripeError,
  createCheckoutSession,
  getCheckoutSession,
  verifyWebhookSignature,
  type CheckoutSession,
} from '../../lib/stripe.js';
import { tradeName } from '../../lib/trades.js';
import { accountsFor } from '../portal/portal.service.js';
import { findById } from '../users/user.service.js';
import { confirmPaymentSchema, createInvoiceSchema } from './invoices.schema.js';
import {
  InvoiceError,
  createInvoice,
  getInvoice,
  listInvoices,
  markPaid,
  rememberSession,
  voidInvoice,
} from './invoices.service.js';
import { record, subjects } from '../history/history.service.js';
import { handleBillingEvent } from '../billing/billing.routes.js';

const invoiceError = (res: Response, err: InvoiceError) =>
  res.status(err.status).json({ error: err.message });

// ---- The office: /api/invoices ----
export const invoicesRouter = Router();
invoicesRouter.use(requireRole('associate', 'manager'));

invoicesRouter.get(
  '/',
  wrap(async (_req, res) => {
    res.json({ invoices: await listInvoices() });
  }),
);

invoicesRouter.post(
  '/',
  wrap(async (req, res) => {
    const { jobId, amount, description } = createInvoiceSchema.parse(req.body);
    try {
      const invoice = await createInvoice({
        jobId,
        amountCents: Math.round(amount * 100),
        description,
        createdBy: req.session.userId!,
      });
      await record('created', { userId: req.session.userId! }, null, subjects.invoice(invoice));
      res.status(201).json({ invoice });
    } catch (err) {
      if (!(err instanceof InvoiceError)) throw err;
      invoiceError(res, err);
    }
  }),
);

invoicesRouter.post(
  '/:id/void',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    try {
      const before = await getInvoice(id);
      const invoice = await voidInvoice(id);
      if (!invoice) return void res.status(404).json({ error: 'Invoice not found' });
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.invoice(before),
        subjects.invoice(invoice),
      );
      res.json({ invoice });
    } catch (err) {
      if (!(err instanceof InvoiceError)) throw err;
      invoiceError(res, err);
    }
  }),
);

// ---- The customer: /api/portal/invoices (mounted on the portal router) ----
export const portalInvoicesRouter = Router();

/** The invoice, if it's on one of the signed-in customer's accounts. */
async function ownInvoice(req: Request, id: number) {
  const user = await findById(req.session.userId!);
  if (!user) return null;
  const invoice = await getInvoice(id);
  const accounts = await accountsFor(user);
  if (!invoice || !accounts.some((a) => a.id === invoice.accountId)) return null;
  return { user, invoice };
}

/** Records a Checkout Session's payment, if Stripe says it's paid. */
async function settle(session: CheckoutSession): Promise<number | null> {
  const invoiceId = Number(session.metadata.invoice_id);
  if (!invoiceId || session.payment_status !== 'paid') return null;
  // Both the webhook and the return page settle the same payment: record it once.
  const before = await getInvoice(invoiceId);
  await markPaid(invoiceId, session.id, session.payment_intent);
  const after = await getInvoice(invoiceId);
  if (before && after && before.status !== after.status)
    await record(
      'updated',
      { system: 'Online payment' },
      subjects.invoice(before),
      subjects.invoice(after),
    );
  return invoiceId;
}

// POST /api/portal/invoices/:id/checkout -> { url } of Stripe's hosted payment page.
portalInvoicesRouter.post(
  '/:id/checkout',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const found = await ownInvoice(req, id);
    if (!found) return void res.status(404).json({ error: 'Invoice not found' });
    const { user, invoice } = found;
    if (invoice.status !== 'open') {
      return void res.status(409).json({ error: `This invoice is already ${invoice.status}` });
    }
    try {
      const session = await createCheckoutSession({
        invoiceId: invoice.id,
        amountCents: invoice.amountCents,
        description: `${tradeName(invoice.serviceType)}: ${invoice.description}`,
        customerEmail: user.email,
        successUrl: `${config.APP_URL}/portal?paid={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${config.APP_URL}/portal`,
        // A double click within 10 minutes reuses the same payment page.
        idempotencyKey: `invoice-${invoice.id}-${Math.floor(Date.now() / 600_000)}`,
      });
      await rememberSession(invoice.id, session.id);
      res.json({ url: session.url });
    } catch (err) {
      if (!(err instanceof StripeError)) throw err;
      res.status(503).json({ error: err.message });
    }
  }),
);

// POST /api/portal/invoices/confirm { sessionId }: back from Stripe, check the payment
// right away instead of waiting for the webhook (or when there isn't one, locally).
portalInvoicesRouter.post(
  '/confirm',
  wrap(async (req, res) => {
    const { sessionId } = confirmPaymentSchema.parse(req.body);
    try {
      const session = await getCheckoutSession(sessionId);
      const found = await ownInvoice(req, Number(session.metadata.invoice_id));
      if (!found) return void res.status(404).json({ error: 'Invoice not found' });
      await settle(session);
      res.json({ invoice: await getInvoice(found.invoice.id) });
    } catch (err) {
      if (!(err instanceof StripeError)) throw err;
      res.status(503).json({ error: err.message });
    }
  }),
);

// ---- Stripe's webhook: POST /api/stripe/webhook (raw body, see app.ts) ----
export async function stripeWebhook(req: Request, res: Response): Promise<void> {
  const secret = config.STRIPE_WEBHOOK_SECRET;
  if (!secret) return void res.status(503).json({ error: 'Webhook not configured' });
  if (!verifyWebhookSignature(req.body as Buffer, req.get('stripe-signature'), secret)) {
    return void res.status(400).json({ error: 'Invalid signature' });
  }
  const event = JSON.parse((req.body as Buffer).toString('utf8')) as {
    type: string;
    data: { object: CheckoutSession };
  };
  // Lyra's own subscriptions share the endpoint with customers' invoice payments.
  if (await handleBillingEvent(event)) return void res.json({ received: true });
  if (
    event.type === 'checkout.session.completed' ||
    event.type === 'checkout.session.async_payment_succeeded'
  ) {
    await settle(event.data.object);
  }
  // Acknowledge everything else so Stripe doesn't retry it.
  res.json({ received: true });
}
