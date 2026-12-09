import type { NextFunction, Request, Response } from 'express';
import { currentCompanyId } from '../db/pool.js';
import { STAFF_ROLES, type Role } from '../modules/users/user.service.js';

declare module 'express-session' {
  interface SessionData {
    userId?: number;
    role?: Role;
    companyId?: number;
  }
}

/** Signed in, and inside their company (src/middleware/tenant.ts). */
const signedIn = (req: Request) => Boolean(req.session.userId) && currentCompanyId() !== undefined;

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!signedIn(req)) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

export const SUBSCRIPTION_ENDED =
  'Your Lyra subscription has ended. A manager can restart it from the Billing page.';

/**
 * One of `roles`. Staff of a company whose subscription has ended are turned away (402),
 * unless `allowLapsed`: the billing page has to work so a manager can restart it.
 */
export function requireRole(...roles: Role[]) {
  return roleCheck(roles, false);
}

export function requireRoleEvenIfLapsed(...roles: Role[]) {
  return roleCheck(roles, true);
}

function roleCheck(roles: Role[], allowLapsed: boolean) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!signedIn(req)) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!req.session.role || !roles.includes(req.session.role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    if (
      !allowLapsed &&
      req.session.role !== 'customer' &&
      res.locals.subscriptionActive === false
    ) {
      res.status(402).json({ error: SUBSCRIPTION_ENDED, code: 'subscription_inactive' });
      return;
    }
    next();
  };
}

/** Managers, associates and technicians: everyone but customers. */
export const requireStaff = requireRole(...STAFF_ROLES);
