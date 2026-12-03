import { Router } from 'express';
import { requireRole } from '../../middleware/auth.js';
import { idParamsSchema, wrap } from '../../lib/http.js';
import { setRoleSchema } from './user.schema.js';
import { RoleChangeError, listUsers, setRole } from './user.service.js';

// The Team page: managers see everyone and decide who is staff.
export const usersRouter = Router();
usersRouter.use(requireRole('manager'));

usersRouter.get(
  '/',
  wrap(async (_req, res) => {
    res.json({ users: await listUsers() });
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
