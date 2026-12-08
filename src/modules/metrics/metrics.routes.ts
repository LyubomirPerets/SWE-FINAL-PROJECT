import { Router } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { wrap } from '../../lib/http.js';
import { metricsQuerySchema } from './metrics.schema.js';
import { managerSummary, technicianSummary } from './metrics.service.js';

// GET /api/metrics/summary?range=30d  the manager's overview of the whole business.
// GET /api/metrics/mine?range=30d     a technician's own jobs.
// Customers get their history with the portal (GET /api/portal).
export const metricsRouter = Router();

metricsRouter.get(
  '/summary',
  requireRole('manager'),
  wrap(async (req, res) => {
    const { range } = metricsQuerySchema.parse(req.query);
    res.json(await managerSummary(range));
  }),
);

metricsRouter.get(
  '/mine',
  requireRole('technician'),
  wrap(async (req, res) => {
    const { range } = metricsQuerySchema.parse(req.query);
    res.json(await technicianSummary(req.session.userId!, range));
  }),
);
