import { Router, type Response } from 'express';
import { requireRole, requireStaff } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import {
  createContactSchema,
  listContactsQuerySchema,
  updateContactSchema,
} from './contacts.schema.js';
import {
  UnknownAccountError,
  createContact,
  deleteContact,
  getContact,
  listContacts,
  updateContact,
} from './contacts.service.js';

const notFound = (res: Response) => res.status(404).json({ error: 'Contact not found' });

export const contactsRouter = Router();

// Everyone signed in can read contacts; technicians can't create, edit, or delete them.
contactsRouter.use(requireStaff);
const officeOnly = requireRole('associate', 'manager');

// GET /api/contacts?accountId=1 lists one account's contacts; without it, every contact.
contactsRouter.get(
  '/',
  wrap(async (req, res) => {
    const { accountId } = listContactsQuerySchema.parse(req.query);
    res.json({ contacts: await listContacts(accountId) });
  }),
);

contactsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const contact = await getContact(id);
    if (!contact) return void notFound(res);
    res.json({ contact });
  }),
);

contactsRouter.post(
  '/',
  officeOnly,
  wrap(async (req, res) => {
    const data = createContactSchema.parse(req.body);
    try {
      res.status(201).json({ contact: await createContact(data) });
    } catch (err) {
      if (!(err instanceof UnknownAccountError)) throw err;
      res
        .status(400)
        .json({ error: 'Validation failed', details: { accountId: ['Account not found'] } });
    }
  }),
);

contactsRouter.patch(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const data = updateContactSchema.parse(req.body);
    const contact = await updateContact(id, data);
    if (!contact) return void notFound(res);
    res.json({ contact });
  }),
);

contactsRouter.delete(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    if (!(await deleteContact(id))) return void notFound(res);
    res.status(204).end();
  }),
);
