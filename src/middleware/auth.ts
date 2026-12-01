import type { NextFunction, Request, Response } from 'express';
import type { Role } from '../modules/users/user.service.js';
import { PERMISSIONS, type Permission } from '../lib/permissions.js';

declare module 'express-session' {
  interface SessionData {
    userId?: number;
    role?: Role;
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.userId) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  next();
}

/** Allows the request only if the user's role grants `permission` (see src/lib/permissions.ts). */
export function requirePermission(permission: Permission) {
  return requireRole(...(PERMISSIONS[permission] as readonly Role[]));
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.session.userId) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!req.session.role || !roles.includes(req.session.role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  };
}
