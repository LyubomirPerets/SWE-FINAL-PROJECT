import { Router } from 'express';
import { z } from 'zod';
import { idSchema, wrap } from '../../lib/http.js';
import { requireRole } from '../../middleware/auth.js';
import { accountHistory, customerHistory, entityHistory } from './history.service.js';

// GET /api/history?accountId=3 | ?customerId=12 | ?entity=job&id=40
const querySchema = z.union([
  z.object({ accountId: idSchema('account id') }),
  z.object({ customerId: idSchema('lead id') }),
  z.object({ entity: z.enum(['job', 'invoice', 'quote']), id: idSchema('id') }),
]);

export const historyRouter = Router();
historyRouter.use(requireRole('associate', 'manager'));

historyRouter.get(
  '/',
  wrap(async (req, res) => {
    const q = querySchema.parse(req.query);
    const history =
      'accountId' in q
        ? await accountHistory(q.accountId)
        : 'customerId' in q
          ? await customerHistory(q.customerId)
          : await entityHistory(q.entity, q.id);
    res.json({ history });
  }),
);
