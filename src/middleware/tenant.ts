import type { NextFunction, Request, Response } from 'express';
import { pool, runAsSystem, runInCompany } from '../db/pool.js';
import type { Role } from '../modules/users/user.service.js';

/** Subscription states in which a company's staff can use Lyra. */
const USABLE = new Set(['active', 'trialing', 'past_due']);

interface Membership {
  company_id: string;
  role: Role;
  subscription_status: string;
}

/**
 * Puts a signed-in request inside its user's company (see src/db/pool.ts), so every query
 * it makes only sees that company's rows. The company and role come from the database on
 * every request, so a move to a new workspace or a removal applies at once.
 * Requests without a signed-in user run outside any company; requireAuth turns them away
 * from everything but sign-in.
 */
export function tenantContext(req: Request, res: Response, next: NextFunction): void {
  const userId = req.session.userId;
  if (!userId) return next();
  runAsSystem(() =>
    pool.query<Membership>(
      `SELECT u.company_id, u.role, c.subscription_status
         FROM users u JOIN companies c ON c.id = u.company_id
        WHERE u.id = $1 AND u.deactivated_at IS NULL`,
      [userId],
    ),
  ).then(({ rows }) => {
    const row = rows[0];
    if (!row) return next();
    const companyId = Number(row.company_id);
    if (req.session.companyId !== companyId) req.session.companyId = companyId;
    if (req.session.role !== row.role) req.session.role = row.role;
    res.locals.subscriptionActive = USABLE.has(row.subscription_status);
    runInCompany(companyId, next);
  }, next);
}
