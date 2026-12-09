import { Router, type Response } from 'express';
import { requireRole, requireStaff } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { createInteractionSchema, listInteractionsQuerySchema } from './interactions.schema.js';
import {
  UnknownContactError,
  createInteraction,
  deleteInteraction,
  getInteraction,
  listInteractions,
} from './interactions.service.js';

const notFound = (res: Response) => res.status(404).json({ error: 'Interaction not found' });

export const interactionsRouter = Router();

// Everyone signed in can read and log interactions (technicians log their visits).
// Only office staff can delete an entry.
interactionsRouter.use(requireStaff);
const officeOnly = requireRole('associate', 'manager');

// GET /api/interactions?accountId=1 or ?contactId=1
interactionsRouter.get(
  '/',
  wrap(async (req, res) => {
    const { accountId, contactId } = listInteractionsQuerySchema.parse(req.query);
    const interactions = await listInteractions(
      accountId !== undefined ? { accountId } : { contactId: contactId! },
    );
    res.json({ interactions });
  }),
);

interactionsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const interaction = await getInteraction(id);
    if (!interaction) return void notFound(res);
    res.json({ interaction });
  }),
);

interactionsRouter.post(
  '/',
  wrap(async (req, res) => {
    const data = createInteractionSchema.parse(req.body);
    try {
      res.status(201).json({ interaction: await createInteraction(data) });
    } catch (err) {
      if (!(err instanceof UnknownContactError)) throw err;
      res
        .status(400)
        .json({ error: 'Validation failed', details: { contactId: ['Contact not found'] } });
    }
  }),
);

interactionsRouter.delete(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    if (!(await deleteInteraction(id))) return void notFound(res);
    res.status(204).end();
  }),
);
