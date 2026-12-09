import { Router, type Response } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { sendInviteEmail } from './auth.emails.js';
import { seatProblem } from '../billing/billing.service.js';
import { inviteUserSchema, setRoleSchema } from './user.schema.js';
import {
  EmailTakenError,
  RoleChangeError,
  TeamChangeError,
  createStaffUser,
  deactivateUser,
  deleteUser,
  findById,
  hasRecords,
  listUsers,
  reactivateUser,
  setRole,
} from './user.service.js';

// The Team page: managers see everyone and decide who is staff.
export const usersRouter = Router();
usersRouter.use(requireRole('manager'));

usersRouter.get(
  '/',
  wrap(async (_req, res) => {
    const users = await listUsers();
    // Removed members with nothing to their name can be deleted for good.
    const deletable = await Promise.all(
      users.map((u) => (u.deactivatedAt ? hasRecords(u.id).then((r) => !r) : false)),
    );
    res.json({ users: users.map((u, i) => ({ ...u, deletable: deletable[i] })) });
  }),
);

// POST /api/users { name, email, role }: adds an associate or technician and emails them a
// link to choose their password. If the email fails, the account still exists and they can
// use "Forgot password", so the response says whether the invite went out.
usersRouter.post(
  '/',
  wrap(async (req, res) => {
    const input = inviteUserSchema.parse(req.body);
    const full = await seatProblem();
    if (full) return void res.status(409).json({ error: full });
    let user;
    try {
      user = await createStaffUser(input);
    } catch (err) {
      if (!(err instanceof EmailTakenError)) throw err;
      const removed = (await listUsers()).find(
        (u) => u.email.toLowerCase() === input.email.toLowerCase() && u.deactivatedAt,
      );
      const message = removed
        ? `${removed.name} was removed from the team. Restore them from the list instead.`
        : 'Someone already has an account with this email. Change their role in the list instead.';
      return void res.status(409).json({ error: message, details: { email: [message] } });
    }
    const manager = await findById(req.session.userId!);
    let invited = true;
    try {
      await sendInviteEmail(user, manager?.name ?? 'Your manager');
    } catch (err) {
      console.error('Invite email failed:', err);
      invited = false;
    }
    res.status(201).json({ user, invited });
  }),
);

usersRouter.patch(
  '/:id/role',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const { role } = setRoleSchema.parse(req.body);
    // Making a customer staff takes a seat; a change between staff roles doesn't.
    const target = (await listUsers()).find((u) => u.id === id);
    if (target?.role === 'customer' && role !== 'customer') {
      const full = await seatProblem();
      if (full) return void res.status(409).json({ error: full });
    }
    try {
      const user = await setRole(req.session.userId!, id, role);
      if (!user) return void res.status(404).json({ error: 'User not found' });
      res.json({ user });
    } catch (err) {
      if (err instanceof RoleChangeError) return void res.status(409).json({ error: err.message });
      throw err;
    }
  }),
);

const teamError = (res: Response, err: unknown) => {
  if (!(err instanceof TeamChangeError)) throw err;
  res.status(409).json({ error: err.message });
};

// POST /api/users/:id/deactivate: removes someone from the team (see deactivateUser).
usersRouter.post(
  '/:id/deactivate',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    try {
      const result = await deactivateUser(req.session.userId!, id);
      if (!result) return void res.status(404).json({ error: 'User not found' });
      res.json(result);
    } catch (err) {
      teamError(res, err);
    }
  }),
);

usersRouter.post(
  '/:id/reactivate',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    const full = await seatProblem();
    if (full) return void res.status(409).json({ error: full });
    try {
      const user = await reactivateUser(id);
      if (!user) return void res.status(404).json({ error: 'User not found' });
      res.json({ user });
    } catch (err) {
      teamError(res, err);
    }
  }),
);

usersRouter.delete(
  '/:id',
  wrap(async (req, res) => {
    const { id } = idParamsSchema.parse(req.params);
    try {
      if (!(await deleteUser(id))) return void res.status(404).json({ error: 'User not found' });
      res.status(204).end();
    } catch (err) {
      teamError(res, err);
    }
  }),
);
