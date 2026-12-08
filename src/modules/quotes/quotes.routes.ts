import { Router, type Request, type Response } from 'express';
import { config } from '../../config.js';
import { sendMail } from '../../lib/mailer.js';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { record, subjects } from '../history/history.service.js';
import { accountsFor } from '../portal/portal.service.js';
import { findById } from '../users/user.service.js';
import {
  acceptQuoteSchema,
  createQuoteSchema,
  listQuotesQuerySchema,
  updateQuoteSchema,
} from './quotes.schema.js';
import {
  QuoteReferenceError,
  QuoteStateError,
  acceptQuote,
  createQuote,
  declineQuote,
  deleteQuote,
  emailQuote,
  getQuote,
  listQuotes,
  sendQuote,
  updateQuote,
} from './quotes.service.js';

const notFound = (res: Response) => res.status(404).json({ error: 'Quote not found' });

/** Turns the service's errors into 400s and 409s; anything else goes to the error handler. */
async function handled(res: Response, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (err) {
    if (err instanceof QuoteStateError) return void res.status(409).json({ error: err.message });
    if (err instanceof QuoteReferenceError)
      return void res
        .status(400)
        .json({ error: 'Validation failed', details: { [err.field]: [err.message] } });
    throw err;
  }
}

// The office: associates and managers write quotes and record the customer's answer.
export const quotesRouter = Router();
quotesRouter.use(requireRole('associate', 'manager'));

quotesRouter.get(
  '/',
  wrap(async (req, res) => {
    res.json({ quotes: await listQuotes(listQuotesQuerySchema.parse(req.query)) });
  }),
);

quotesRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const quote = await getQuote(idParamsSchema.parse(req.params).id);
    if (!quote) return void notFound(res);
    res.json({ quote });
  }),
);

quotesRouter.post(
  '/',
  wrap(async (req, res) => {
    const input = createQuoteSchema.parse(req.body);
    await handled(res, async () => {
      const quote = await createQuote(input, req.session.userId!);
      await record('created', { userId: req.session.userId! }, null, subjects.quote(quote));
      res.status(201).json({ quote });
    });
  }),
);

quotesRouter.patch(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const input = updateQuoteSchema.parse(req.body);
    await handled(res, async () => {
      const before = await getQuote(id);
      const quote = await updateQuote(id, input);
      if (!quote) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.quote(before),
        subjects.quote(quote),
      );
      res.json({ quote });
    });
  }),
);

quotesRouter.post(
  '/:id/send',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    await handled(res, async () => {
      const before = await getQuote(id);
      const quote = await sendQuote(id);
      if (!quote) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.quote(before),
        subjects.quote(quote),
      );
      res.json({ quote });
    });
  }),
);

// POST /api/quotes/:id/email: emails it to the customer (and marks a draft as sent).
quotesRouter.post(
  '/:id/email',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    await handled(res, async () => {
      const before = await getQuote(id);
      let result;
      try {
        result = await emailQuote(id, config.APP_URL, sendMail);
      } catch (err) {
        if (err instanceof QuoteStateError) throw err;
        console.error('Quote email failed:', err);
        return void res.status(502).json({ error: 'The email didn’t send. Try again.' });
      }
      if (!result) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.quote(before),
        subjects.quote(result.quote),
      );
      res.json(result);
    });
  }),
);

quotesRouter.post(
  '/:id/accept',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const { scheduledAt, assignedTo } = acceptQuoteSchema.parse(req.body ?? {});
    await handled(res, async () => {
      const before = await getQuote(id);
      const result = await acceptQuote(
        id,
        { userId: req.session.userId!, via: 'office' },
        scheduledAt ? { scheduledAt, assignedTo } : undefined,
      );
      if (!result) return void notFound(res);
      const by = { userId: req.session.userId! };
      await record('updated', by, before && subjects.quote(before), subjects.quote(result.quote));
      if (result.job) await record('created', by, null, subjects.job(result.job));
      res.json(result);
    });
  }),
);

quotesRouter.post(
  '/:id/decline',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    await handled(res, async () => {
      const before = await getQuote(id);
      const quote = await declineQuote(id, 'office');
      if (!quote) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.quote(before),
        subjects.quote(quote),
      );
      res.json({ quote });
    });
  }),
);

quotesRouter.delete(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    await handled(res, async () => {
      const before = await getQuote(id);
      if (!before || !(await deleteQuote(id))) return void notFound(res);
      await record('deleted', { userId: req.session.userId! }, subjects.quote(before), null);
      res.status(204).end();
    });
  }),
);

// The portal: a customer answers a sent quote for one of their own accounts.
export const portalQuotesRouter = Router();

/** The quote, if it's for one of this customer's accounts and they may see it. */
async function customersQuote(req: Request) {
  const { id } = idParamsSchema.parse(req.params);
  const user = await findById(req.session.userId!);
  const quote = await getQuote(id);
  if (!user || !quote || quote.status === 'draft' || quote.accountId === null) return null;
  const accounts = await accountsFor(user);
  return accounts.some((a) => a.id === quote.accountId) ? quote : null;
}

portalQuotesRouter.post(
  '/:id/accept',
  wrap(async (req, res) => {
    const quote = await customersQuote(req);
    if (!quote) return void notFound(res);
    await handled(res, async () => {
      const result = await acceptQuote(quote.id, { userId: req.session.userId!, via: 'portal' });
      await record(
        'updated',
        { userId: req.session.userId! },
        subjects.quote(quote),
        subjects.quote(result!.quote),
      );
      res.json({ quote: result!.quote });
    });
  }),
);

portalQuotesRouter.post(
  '/:id/decline',
  wrap(async (req, res) => {
    const quote = await customersQuote(req);
    if (!quote) return void notFound(res);
    await handled(res, async () => {
      const declined = (await declineQuote(quote.id, 'portal'))!;
      await record(
        'updated',
        { userId: req.session.userId! },
        subjects.quote(quote),
        subjects.quote(declined),
      );
      res.json({ quote: declined });
    });
  }),
);
