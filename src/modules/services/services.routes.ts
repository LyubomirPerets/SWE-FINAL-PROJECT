import { Router, type Response } from 'express';
import { requireAuth, requirePermission } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { createServiceSchema, updateServiceSchema } from './services.schema.js';
import {
  ServiceInUseError,
  ServiceNameTakenError,
  createService,
  deleteService,
  getService,
  listServices,
  updateService,
} from './services.service.js';

const notFound = (res: Response) => res.status(404).json({ error: 'Service not found' });
const nameTaken = (res: Response) =>
  res.status(409).json({
    error: 'A service with that name already exists',
    details: { name: ['A service with that name already exists'] },
  });

export const servicesRouter = Router();

// Everyone signed in can read the catalog; only managers change it.
// (Assigning services to an account is separate: see accounts.routes.ts.)
servicesRouter.use(requireAuth);
const canWriteCatalog = requirePermission('services:write');

servicesRouter.get(
  '/',
  wrap(async (_req, res) => {
    res.json({ services: await listServices() });
  }),
);

servicesRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const service = await getService(id);
    if (!service) return void notFound(res);
    res.json({ service });
  }),
);

servicesRouter.post(
  '/',
  canWriteCatalog,
  wrap(async (req, res) => {
    const data = createServiceSchema.parse(req.body);
    try {
      res.status(201).json({ service: await createService(data) });
    } catch (err) {
      if (!(err instanceof ServiceNameTakenError)) throw err;
      nameTaken(res);
    }
  }),
);

servicesRouter.patch(
  '/:id',
  canWriteCatalog,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const data = updateServiceSchema.parse(req.body);
    try {
      const service = await updateService(id, data);
      if (!service) return void notFound(res);
      res.json({ service });
    } catch (err) {
      if (!(err instanceof ServiceNameTakenError)) throw err;
      nameTaken(res);
    }
  }),
);

servicesRouter.delete(
  '/:id',
  canWriteCatalog,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    try {
      if (!(await deleteService(id))) return void notFound(res);
      res.status(204).end();
    } catch (err) {
      if (!(err instanceof ServiceInUseError)) throw err;
      res.status(409).json({
        error: 'Accounts still subscribe to this service. Remove it from them first.',
      });
    }
  }),
);
