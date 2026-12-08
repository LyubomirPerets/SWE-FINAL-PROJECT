import { Router, type Response } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { record, subjects } from '../history/history.service.js';
import { JobReferenceError } from '../jobs/jobs.service.js';
import {
  declineRequestSchema,
  listRequestsQuerySchema,
  scheduleRequestSchema,
} from './requests.schema.js';
import {
  RequestClosedError,
  declineRequest,
  listRequests,
  scheduleRequest,
} from './requests.service.js';

// The office's queue of service requests from the customer portal.
export const requestsRouter = Router();
requestsRouter.use(requireRole('associate', 'manager'));

const notFound = (res: Response) => res.status(404).json({ error: 'Request not found' });
const closed = (res: Response, err: RequestClosedError) =>
  res.status(409).json({ error: err.message });

requestsRouter.get(
  '/',
  wrap(async (req, res) => {
    const { status } = listRequestsQuerySchema.parse(req.query);
    res.json({ requests: await listRequests(status) });
  }),
);

requestsRouter.post(
  '/:id/schedule',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const data = scheduleRequestSchema.parse(req.body);
    try {
      const result = await scheduleRequest(id, data, req.session.userId!);
      if (!result) return void notFound(res);
      await record('created', { userId: req.session.userId! }, null, subjects.job(result.job));
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof RequestClosedError) return void closed(res, err);
      if (err instanceof JobReferenceError) {
        res
          .status(400)
          .json({ error: 'Validation failed', details: { [err.field]: [err.message] } });
        return;
      }
      throw err;
    }
  }),
);

requestsRouter.post(
  '/:id/decline',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const { response } = declineRequestSchema.parse(req.body);
    try {
      const request = await declineRequest(id, response);
      if (!request) return void notFound(res);
      res.json({ request });
    } catch (err) {
      if (err instanceof RequestClosedError) return void closed(res, err);
      throw err;
    }
  }),
);
