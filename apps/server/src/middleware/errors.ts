import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { HttpError } from '../lib/http.js';

export function notFound(req: Request, _res: Response, next: NextFunction): void {
  next(new HttpError(404, `no route for ${req.method} ${req.path}`));
}

/** Central error handler: safe messages only, never stack traces or request bodies. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) {
    req.socket.destroy();
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'validation failed',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  if (err instanceof HttpError) {
    res
      .status(err.status)
      .json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
    return;
  }
  // body-parser errors carry a status and a type; Postgres errors carry a SQLSTATE code.
  const e = err as { status?: number; type?: string; message?: string; code?: unknown };
  if (e.code === '23505') {
    // unique_violation: two requests raced to write the same op or create the same entity.
    // The loser's retry is answered from the idempotency table, so tell it to retry, and
    // don't report it as a 5xx (the client's monitor counts 5xx as a failing network).
    res.status(409).set('Retry-After', '0').json({ error: 'concurrent write, retry' });
    return;
  }
  if (typeof e.status === 'number' && e.status >= 400 && e.status < 500) {
    const message =
      e.type === 'entity.too.large'
        ? 'request body too large'
        : e.type === 'entity.parse.failed'
          ? 'malformed JSON body'
          : e.type === 'encoding.unsupported'
            ? 'unsupported content encoding'
            : 'bad request';
    res.status(e.status).json({ error: message });
    return;
  }
  console.error(`[error] ${req.method} ${req.path}:`, err instanceof Error ? err.stack : err);
  res.status(500).json({ error: 'internal server error' });
}
