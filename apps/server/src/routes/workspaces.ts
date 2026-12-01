import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { Db } from '../db/client.js';
import { hashToken, newToken, toIso } from '../lib/http.js';
import { requireWorkspace, workspaceOf } from '../middleware/auth.js';

export function workspaceRoutes(db: Db): Router {
  const r = Router();

  /** Creates an anonymous workspace. The token is returned once and stored only as a hash. */
  r.post('/', async (_req, res) => {
    const id = randomUUID();
    const token = newToken();
    await db.query('INSERT INTO workspaces (id, token_hash) VALUES ($1, $2)', [
      id,
      hashToken(token),
    ]);
    res.status(201).json({ workspaceId: id, token });
  });

  r.get('/me', requireWorkspace(db), async (req, res) => {
    const id = workspaceOf(req);
    const { rows } = await db.query<{ created_at: unknown }>(
      'SELECT created_at FROM workspaces WHERE id = $1',
      [id],
    );
    res.json({ workspaceId: id, createdAt: toIso(rows[0]!.created_at) });
  });

  return r;
}
