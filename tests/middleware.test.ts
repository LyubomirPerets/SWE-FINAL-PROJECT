import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { runInCompany } from '../src/db/pool.js';
import { requireAuth, requireRole, requireRoleEvenIfLapsed } from '../src/middleware/auth.js';

/**
 * Runs the middleware the way tenantContext would leave it: inside company 1 when the
 * session has a user (unless `company` is null), with the subscription active unless
 * `lapsed`.
 */
function run(
  middleware: (req: Request, res: Response, next: NextFunction) => void,
  session: Partial<Request['session']>,
  { company = 1 as number | null, lapsed = false } = {},
) {
  const req = { session } as Request;
  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    locals: { subscriptionActive: !lapsed },
  };
  const next = vi.fn();
  const call = () => middleware(req, res as unknown as Response, next);
  if (session.userId && company !== null) runInCompany(company, call);
  else call();
  return { res, next };
}

describe('requireAuth', () => {
  it('returns 401 without a logged-in user', () => {
    const { res, next } = run(requireAuth, {});
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next for a logged-in user', () => {
    const { res, next } = run(requireAuth, { userId: 1, role: 'associate' });
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });
});

describe('requireRole', () => {
  const managerOnly = requireRole('manager');

  it('returns 401 without a logged-in user', () => {
    const { res, next } = run(managerOnly, {});
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 403 for a user without the required role', () => {
    const { res, next } = run(managerOnly, { userId: 2, role: 'associate' });
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Forbidden' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 403 when the session has no role', () => {
    const { res, next } = run(managerOnly, { userId: 2 });
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('calls next for a user with the required role', () => {
    const { res, next } = run(managerOnly, { userId: 1, role: 'manager' });
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
  });

  it('accepts any of several allowed roles', () => {
    const { next } = run(requireRole('associate', 'manager'), { userId: 2, role: 'associate' });
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('companies', () => {
  it('turns away a session that is not inside a company', () => {
    const { res, next } = run(requireAuth, { userId: 1, role: 'manager' }, { company: null });
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 402 to staff once the subscription has ended', () => {
    const { res, next } = run(
      requireRole('manager'),
      { userId: 1, role: 'manager' },
      { lapsed: true },
    );
    expect(res.status).toHaveBeenCalledWith(402);
    expect(next).not.toHaveBeenCalled();
  });

  it('still lets a manager reach billing after the subscription has ended', () => {
    const { next } = run(
      requireRoleEvenIfLapsed('manager'),
      { userId: 1, role: 'manager' },
      { lapsed: true },
    );
    expect(next).toHaveBeenCalledOnce();
  });
});
