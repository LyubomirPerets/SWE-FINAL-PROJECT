import { Router, type Request, type Response } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { portalInvoicesRouter } from '../invoices/invoices.routes.js';
import { portalQuotesRouter } from '../quotes/quotes.routes.js';
import { createRequestSchema } from '../requests/requests.schema.js';
import {
  RequestClosedError,
  cancelRequest,
  createRequest,
  getRequest,
} from '../requests/requests.service.js';
import { findById, type PublicUser } from '../users/user.service.js';
import { accountsFor, createLeadFromPortal, portalSummary } from './portal.service.js';

// The customer portal. Customers only: staff use the CRM pages.
export const portalRouter = Router();
portalRouter.use(requireRole('customer'));
portalRouter.use('/invoices', portalInvoicesRouter);
portalRouter.use('/quotes', portalQuotesRouter);

async function me(req: Request, res: Response): Promise<PublicUser | null> {
  const user = await findById(req.session.userId!);
  if (!user) res.status(401).json({ error: 'Authentication required' });
  return user;
}

portalRouter.get(
  '/',
  wrap(async (req, res) => {
    const user = await me(req, res);
    if (user) res.json(await portalSummary(user));
  }),
);

// POST /api/portal/requests: ask for work. With an account it goes to the office's request
// queue; without one it becomes a lead.
portalRouter.post(
  '/requests',
  wrap(async (req, res) => {
    const user = await me(req, res);
    if (!user) return;
    if (!user.emailVerified) {
      res.status(403).json({ error: 'Confirm your email before sending a request.' });
      return;
    }
    const input = createRequestSchema.parse(req.body);
    const accounts = await accountsFor(user);
    if (accounts.length === 0) {
      res.status(201).json({ lead: await createLeadFromPortal(user, input) });
      return;
    }
    const accountId = input.accountId ?? (accounts.length === 1 ? accounts[0]!.id : undefined);
    if (!accountId || !accounts.some((a) => a.id === accountId)) {
      res.status(400).json({
        error: 'Validation failed',
        details: { accountId: ['Choose which property this is for'] },
      });
      return;
    }
    const request = await createRequest({ ...input, accountId, requestedBy: user.id });
    res.status(201).json({ request });
  }),
);

// DELETE /api/portal/requests/:id cancels one of your open requests.
portalRouter.delete(
  '/requests/:id',
  wrap(async (req, res) => {
    const user = await me(req, res);
    if (!user) return;
    const { id } = idParamsSchema.parse(req.params);
    const request = await getRequest(id);
    const accounts = await accountsFor(user);
    if (!request || !accounts.some((a) => a.id === request.accountId)) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    try {
      res.json({ request: await cancelRequest(id) });
    } catch (err) {
      if (!(err instanceof RequestClosedError)) throw err;
      res.status(409).json({ error: 'This request was already handled' });
    }
  }),
);
