import type { NextFunction, Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { errorHandler, notFound } from '../src/middleware/error.js';

function fakeRes() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
}

function handle(err: unknown) {
  const res = fakeRes();
  errorHandler(err, {} as Request, res as unknown as Response, vi.fn() as NextFunction);
  return res;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('errorHandler', () => {
  it('turns a ZodError into 400 with field details', () => {
    const parsed = z.object({ a: z.string() }).safeParse({});
    if (parsed.success) throw new Error('expected validation to fail');
    const res = handle(parsed.error);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Validation failed',
      details: { a: [expect.any(String)] },
    });
  });

  it('maps status 400 to "Malformed request body"', () => {
    const res = handle({ status: 400 });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Malformed request body' });
  });

  it('maps status 413 to "Request body too large"', () => {
    const res = handle({ status: 413 });
    expect(res.status).toHaveBeenCalledWith(413);
    expect(res.json).toHaveBeenCalledWith({ error: 'Request body too large' });
  });

  it('uses "Bad request" for other 4xx statuses', () => {
    const res = handle({ status: 415 });
    expect(res.status).toHaveBeenCalledWith(415);
    expect(res.json).toHaveBeenCalledWith({ error: 'Bad request' });
  });

  it('returns a generic 500 without leaking the error message', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = handle(new Error('db password is hunter2'));
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' });
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('hunter2');
  });

  it('treats non-4xx and non-numeric statuses as 500', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const err of [{ status: 503 }, { status: '400' }]) {
      const res = handle(err);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' });
    }
  });
});

describe('notFound', () => {
  it('returns 404 JSON', () => {
    const res = fakeRes();
    notFound({} as Request, res as unknown as Response);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Not found' });
  });
});
