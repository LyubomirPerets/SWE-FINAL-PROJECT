import { Router, type Response } from 'express';
import { requireRole, requireStaff } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import {
  TERM_ORDER_MESSAGE,
  createAccountSchema,
  setAccountServicesSchema,
  updateAccountSchema,
} from './accounts.schema.js';
import {
  TermOrderError,
  UnknownServiceError,
  createAccount,
  deleteAccount,
  getAccount,
  listAccounts,
  renewAccount,
  setAccountServices,
  updateAccount,
} from './accounts.service.js';
import { record, subjects } from '../history/history.service.js';

const notFound = (res: Response) => res.status(404).json({ error: 'Account not found' });

export const accountsRouter = Router();

// Everyone signed in can read accounts; technicians can't create, edit, or delete them.
accountsRouter.use(requireStaff);
const officeOnly = requireRole('associate', 'manager');

accountsRouter.get(
  '/',
  wrap(async (_req, res) => {
    res.json({ accounts: await listAccounts() });
  }),
);

accountsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const account = await getAccount(id);
    if (!account) return void notFound(res);
    res.json({ account });
  }),
);

accountsRouter.post(
  '/',
  officeOnly,
  wrap(async (req, res) => {
    const data = createAccountSchema.parse(req.body);
    const account = await createAccount(data);
    await record('created', { userId: req.session.userId! }, null, subjects.account(account));
    res.status(201).json({ account });
  }),
);

accountsRouter.patch(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const data = updateAccountSchema.parse(req.body);
    try {
      const before = await getAccount(id);
      const account = await updateAccount(id, data);
      if (!account) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.account(before),
        subjects.account(account),
      );
      res.json({ account });
    } catch (err) {
      if (!(err instanceof TermOrderError)) throw err;
      res
        .status(400)
        .json({ error: 'Validation failed', details: { endDate: [TERM_ORDER_MESSAGE] } });
    }
  }),
);

// POST /api/accounts/:id/renew extends the term by a year and marks it 'renewed'.
accountsRouter.post(
  '/:id/renew',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const before = await getAccount(id);
    const account = await renewAccount(id);
    if (!account) return void notFound(res);
    await record(
      'updated',
      { userId: req.session.userId! },
      before && subjects.account(before),
      subjects.account(account),
    );
    res.json({ account });
  }),
);

accountsRouter.delete(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const before = await getAccount(id);
    if (!before || !(await deleteAccount(id))) return void notFound(res);
    await record('deleted', { userId: req.session.userId! }, subjects.account(before), null);
    res.status(204).end();
  }),
);

// PUT /api/accounts/:id/services { serviceIds: [1, 2] } sets the account's services.
accountsRouter.put(
  '/:id/services',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const { serviceIds } = setAccountServicesSchema.parse(req.body);
    try {
      const before = await getAccount(id);
      const account = await setAccountServices(id, serviceIds);
      if (!account) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.account(before),
        subjects.account(account),
      );
      res.json({ account });
    } catch (err) {
      if (!(err instanceof UnknownServiceError)) throw err;
      res.status(400).json({
        error: 'Validation failed',
        details: { serviceIds: ['One or more services no longer exist'] },
      });
    }
  }),
);
