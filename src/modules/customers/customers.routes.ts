import { Router, type NextFunction, type Request, type Response } from 'express';
import { requireRole, requireStaff } from '../../middleware/auth.js';
import {
  CONTACT_METHOD_MESSAGE,
  createCustomerSchema,
  customerParamsSchema,
  updateCustomerSchema,
} from './customers.schema.js';
import { getAccount } from '../accounts/accounts.service.js';
import { record, subjects } from '../history/history.service.js';
import {
  AlreadyConvertedError,
  MissingContactMethodError,
  NotAnOpportunityError,
  convertCustomer,
  createCustomer,
  deleteCustomer,
  getCustomer,
  listCustomers,
  updateCustomer,
} from './customers.service.js';

type Handler = (req: Request, res: Response) => Promise<void>;
const wrap = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};

const notFound = (res: Response) => res.status(404).json({ error: 'Customer not found' });
const alreadyConverted = (res: Response) =>
  res.status(409).json({ error: 'This customer is already an account. Edit the account instead.' });

export const customersRouter = Router();

// Everyone signed in can read customers; technicians can't create, edit, or delete them.
customersRouter.use(requireStaff);
const officeOnly = requireRole('associate', 'manager');

customersRouter.get(
  '/',
  wrap(async (_req, res) => {
    res.json({ customers: await listCustomers() });
  }),
);

customersRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const { id } = customerParamsSchema.parse(req.params);
    const customer = await getCustomer(id);
    if (!customer) return void notFound(res);
    res.json({ customer });
  }),
);

customersRouter.post(
  '/',
  officeOnly,
  wrap(async (req, res) => {
    const data = createCustomerSchema.parse(req.body);
    const customer = await createCustomer(data, req.session.userId!);
    await record('created', { userId: req.session.userId! }, null, subjects.customer(customer));
    res.status(201).json({ customer });
  }),
);

customersRouter.patch(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = customerParamsSchema.parse(req.params);
    const data = updateCustomerSchema.parse(req.body);
    try {
      const before = await getCustomer(id);
      const customer = await updateCustomer(id, data);
      if (!customer) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.customer(before),
        subjects.customer(customer),
      );
      res.json({ customer });
    } catch (err) {
      if (err instanceof AlreadyConvertedError) return void alreadyConverted(res);
      if (!(err instanceof MissingContactMethodError)) throw err;
      res
        .status(400)
        .json({ error: 'Validation failed', details: { phone: [CONTACT_METHOD_MESSAGE] } });
    }
  }),
);

// POST /api/customers/:id/convert turns an opportunity into an account.
customersRouter.post(
  '/:id/convert',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = customerParamsSchema.parse(req.params);
    try {
      const before = await getCustomer(id);
      const result = await convertCustomer(id);
      if (!result) return void notFound(res);
      const account = (await getAccount(result.accountId))!;
      await record(
        'converted',
        { userId: req.session.userId! },
        before && subjects.customer(before),
        subjects.customer(result.customer),
      );
      await record('created', { userId: req.session.userId! }, null, subjects.account(account));
      res.status(201).json({ customer: result.customer, account });
    } catch (err) {
      if (err instanceof AlreadyConvertedError) return void alreadyConverted(res);
      if (!(err instanceof NotAnOpportunityError)) throw err;
      res
        .status(409)
        .json({ error: 'Only opportunities can be converted. Qualify the lead first.' });
    }
  }),
);

customersRouter.delete(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = customerParamsSchema.parse(req.params);
    const before = await getCustomer(id);
    if (!before || !(await deleteCustomer(id))) return void notFound(res);
    await record('deleted', { userId: req.session.userId! }, subjects.customer(before), null);
    res.status(204).end();
  }),
);
