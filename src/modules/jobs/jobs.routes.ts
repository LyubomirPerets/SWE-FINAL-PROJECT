import { Router, type Request, type Response } from 'express';
import { requireRole, requireStaff } from '../../middleware/auth.js';
import { wrap } from '../../lib/http.js';
import {
  createJobSchema,
  jobParamsSchema,
  listJobsQuerySchema,
  technicianUpdateJobSchema,
  updateJobSchema,
} from './jobs.schema.js';
import {
  JobReferenceError,
  createJob,
  deleteJob,
  getJob,
  listJobs,
  listTechnicians,
  updateJob,
  type Job,
} from './jobs.service.js';
import { record, subjects } from '../history/history.service.js';

export const jobsRouter = Router();

// Office staff (associates, managers) manage all jobs.
// Technicians see and update only the jobs assigned to them; anyone else's is a 404 to them,
// so they can't tell which ids exist.
jobsRouter.use(requireStaff);
const officeOnly = requireRole('associate', 'manager');

const notFound = (res: Response) => res.status(404).json({ error: 'Job not found' });
const isTechnician = (req: Request) => req.session.role === 'technician';
const canSee = (req: Request, job: Job) =>
  !isTechnician(req) || job.assignedTo === req.session.userId;

function referenceError(res: Response, err: JobReferenceError) {
  res.status(400).json({ error: 'Validation failed', details: { [err.field]: [err.message] } });
}

jobsRouter.get(
  '/',
  wrap(async (req, res) => {
    const query = listJobsQuerySchema.parse(req.query);
    const jobs = await listJobs(query, isTechnician(req) ? req.session.userId : undefined);
    res.json({ jobs });
  }),
);

// The technicians a job can be assigned to, for the office's job form.
jobsRouter.get(
  '/technicians',
  officeOnly,
  wrap(async (_req, res) => {
    res.json({ technicians: await listTechnicians() });
  }),
);

jobsRouter.get(
  '/:id',
  wrap(async (req, res) => {
    const { id } = jobParamsSchema.parse(req.params);
    const job = await getJob(id);
    if (!job || !canSee(req, job)) return void notFound(res);
    res.json({ job });
  }),
);

jobsRouter.post(
  '/',
  officeOnly,
  wrap(async (req, res) => {
    const data = createJobSchema.parse(req.body);
    try {
      const job = await createJob(data, req.session.userId!);
      await record('created', { userId: req.session.userId! }, null, subjects.job(job));
      res.status(201).json({ job });
    } catch (err) {
      if (!(err instanceof JobReferenceError)) throw err;
      referenceError(res, err);
    }
  }),
);

// Technicians may change only status and notes, and only on their own jobs.
jobsRouter.patch(
  '/:id',
  wrap(async (req, res) => {
    const { id } = jobParamsSchema.parse(req.params);
    if (isTechnician(req)) {
      const data = technicianUpdateJobSchema.parse(req.body);
      const job = await getJob(id);
      if (!job || !canSee(req, job)) return void notFound(res);
      const updated = (await updateJob(id, data))!;
      await record(
        'updated',
        { userId: req.session.userId! },
        subjects.job(job),
        subjects.job(updated),
      );
      res.json({ job: updated });
      return;
    }
    const data = updateJobSchema.parse(req.body);
    try {
      const before = await getJob(id);
      const job = await updateJob(id, data);
      if (!job) return void notFound(res);
      await record(
        'updated',
        { userId: req.session.userId! },
        before && subjects.job(before),
        subjects.job(job),
      );
      res.json({ job });
    } catch (err) {
      if (!(err instanceof JobReferenceError)) throw err;
      referenceError(res, err);
    }
  }),
);

jobsRouter.delete(
  '/:id',
  officeOnly,
  wrap(async (req, res) => {
    const { id } = jobParamsSchema.parse(req.params);
    const before = await getJob(id);
    if (!before || !(await deleteJob(id))) return void notFound(res);
    await record('deleted', { userId: req.session.userId! }, subjects.job(before), null);
    res.status(204).end();
  }),
);
