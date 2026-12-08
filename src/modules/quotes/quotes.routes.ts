import { Router, type Request, type Response } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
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
      res.status(201).json({ quote: await createQuote(input, req.session.userId!) });
    });
  }),
);

quotesRouter.patch(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const input = updateQuoteSchema.parse(req.body);
    await handled(res, async () => {
      const quote = await updateQuote(id, input);
      if (!quote) return void notFound(res);
      res.json({ quote });
    });
  }),
);

quotesRouter.post(
  '/:id/send',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    await handled(res, async () => {
      const quote = await sendQuote(id);
      if (!quote) return void notFound(res);
      res.json({ quote });
    });
  }),
);

quotesRouter.post(
  '/:id/accept',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const { scheduledAt, assignedTo } = acceptQuoteSchema.parse(req.body ?? {});
    await handled(res, async () => {
      const result = await acceptQuote(
        id,
        { userId: req.session.userId!, via: 'office' },
        scheduledAt ? { scheduledAt, assignedTo } : undefined,
      );
      if (!result) return void notFound(res);
      res.json(result);
    });
  }),
);

quotesRouter.post(
  '/:id/decline',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    await handled(res, async () => {
      const quote = await declineQuote(id, 'office');
      if (!quote) return void notFound(res);
      res.json({ quote });
    });
  }),
);

quotesRouter.delete(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    await handled(res, async () => {
      if (!(await deleteQuote(id))) return void notFound(res);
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
      res.json({ quote: await declineQuote(quote.id, 'portal') });
    });
  }),
);
