import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/auth.js';
import { wrap } from '../../lib/http.js';
import { exportCsv, exportNames } from './exports.service.js';

// GET /api/exports/accounts.csv (also leads, jobs, invoices): office staff only.
export const exportsRouter = Router();
exportsRouter.use(requireRole('associate', 'manager'));

const paramsSchema = z.object({ name: z.enum(exportNames) });

exportsRouter.get(
  '/:name.csv',
  wrap(async (req, res) => {
    const { name } = paramsSchema.parse(req.params);
    const csv = await exportCsv(name);
    const date = new Date().toISOString().slice(0, 10);
    res
      .type('text/csv; charset=utf-8')
      .attachment(`lyra-${name}-${date}.csv`)
      .set('Cache-Control', 'no-store')
      .send(csv);
  }),
);
