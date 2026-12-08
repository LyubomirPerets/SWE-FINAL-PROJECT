import { Router } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { sendInviteEmail } from './auth.emails.js';
import { inviteUserSchema, setRoleSchema } from './user.schema.js';
import {
  EmailTakenError,
  RoleChangeError,
  createStaffUser,
  findById,
  listUsers,
  setRole,
} from './user.service.js';

// The Team page: managers see everyone and decide who is staff.
export const usersRouter = Router();
usersRouter.use(requireRole('manager'));

usersRouter.get(
  '/',
  wrap(async (_req, res) => {
    res.json({ users: await listUsers() });
  }),
);

// POST /api/users { name, email, role }: adds an associate or technician and emails them a
// link to choose their password. If the email fails, the account still exists and they can
// use "Forgot password", so the response says whether the invite went out.
usersRouter.post(
  '/',
  wrap(async (req, res) => {
    const input = inviteUserSchema.parse(req.body);
    let user;
    try {
      user = await createStaffUser(input);
    } catch (err) {
      if (!(err instanceof EmailTakenError)) throw err;
      const message =
        'Someone already has an account with this email. Change their role in the list instead.';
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
