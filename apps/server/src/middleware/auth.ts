import type { NextFunction, Request, Response } from 'express';
import type { Db } from '../db/client.js';
import { hashToken, HttpError } from '../lib/http.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireWorkspace from the bearer token. Every entity query is scoped by it. */
    workspaceId?: string;
  }
}

export function requireWorkspace(db: Db) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(header);
    if (!match) throw new HttpError(401, 'missing or malformed bearer token');
    const { rows } = await db.query<{ id: string }>(
      'SELECT id FROM workspaces WHERE token_hash = $1',
      [hashToken(match[1]!)],
    );
    const row = rows[0];
    if (!row) throw new HttpError(401, 'unknown workspace token');
    req.workspaceId = row.id;
    next();
  };
}

/** The workspace id set by requireWorkspace. Throws if the route forgot the middleware. */
export function workspaceOf(req: Request): string {
  if (!req.workspaceId) throw new Error('requireWorkspace middleware missing on this route');
  return req.workspaceId;
}
