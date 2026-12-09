import { Router, type Response } from 'express';
import { requireRole, requireStaff } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { createFileSchema, listFilesQuerySchema, updateFileSchema } from './files.schema.js';
import {
  UnknownAccountError,
  createFile,
  deleteFile,
  getFile,
  listFiles,
  updateFile,
} from './files.service.js';

const notFound = (res: Response) => res.status(404).json({ error: 'File not found' });

export const filesRouter = Router();

// Everyone signed in can read file records; technicians can't add, edit, or delete them.
filesRouter.use(requireStaff);
const officeOnly = requireRole('associate', 'manager');

// GET /api/files?accountId=1
filesRouter.get(
  '/',
  wrap(async (req, res) => {
    const { accountId } = listFilesQuerySchema.parse(req.query);
    res.json({ files: await listFiles(accountId) });
  }),
);

filesRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const file = await getFile(id);
    if (!file) return void notFound(res);
    res.json({ file });
  }),
);

filesRouter.post(
  '/',
  officeOnly,
  wrap(async (req, res) => {
    const data = createFileSchema.parse(req.body);
    try {
      res.status(201).json({ file: await createFile(data) });
    } catch (err) {
      if (!(err instanceof UnknownAccountError)) throw err;
      res
        .status(400)
        .json({ error: 'Validation failed', details: { accountId: ['Account not found'] } });
    }
  }),
);

filesRouter.patch(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const data = updateFileSchema.parse(req.body);
    const file = await updateFile(id, data);
    if (!file) return void notFound(res);
    res.json({ file });
  }),
);

filesRouter.delete(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    if (!(await deleteFile(id))) return void notFound(res);
    res.status(204).end();
  }),
);
