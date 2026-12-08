// POST /api/import/:kind (leads | accounts): checks mapped CSV rows; with commit, imports them.
import { Router } from 'express';
import { z } from 'zod';
import { wrap } from '../../lib/http.js';
import { requireRole } from '../../middleware/auth.js';
import { importBodySchema, importKinds, runImport } from './import.service.js';

export const importRouter = Router();
importRouter.use(requireRole('associate', 'manager'));

importRouter.post(
  '/:kind',
  wrap(async (req, res) => {
    const { kind } = z.object({ kind: z.enum(importKinds) }).parse(req.params);
    const { rows, commit } = importBodySchema.parse(req.body);
    res.json(await runImport(kind, rows, commit, req.session.userId!));
  }),
);
