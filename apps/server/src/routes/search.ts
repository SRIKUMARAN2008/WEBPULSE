import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { workspaceOf } from '../middleware/auth.js';
import { rowToEntity } from '../services/entities.js';

const QuerySchema = z.object({
  q: z.string().max(200).default(''),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Escapes LIKE wildcards so user input is matched literally. */
const likePattern = (q: string): string => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Server-side search and statistics. When the network is degraded the web app runs the same
 * computation locally over IndexedDB instead; the response says where it ran.
 */
export function searchRoutes(db: Db): Router {
  const r = Router();
  r.get('/', async (req, res) => {
    const started = performance.now();
    const { q, limit } = QuerySchema.parse(req.query);
    const workspaceId = workspaceOf(req);
    const pattern = likePattern(q.trim());

    const tasks = await db.query<Record<string, unknown>>(
      `SELECT * FROM tasks WHERE workspace_id = $1 AND deleted_at IS NULL AND title ILIKE $2
       ORDER BY updated_at DESC LIMIT $3`,
      [workspaceId, pattern, limit],
    );
    const notes = await db.query<Record<string, unknown>>(
      `SELECT * FROM notes WHERE workspace_id = $1 AND deleted_at IS NULL
         AND (title ILIKE $2 OR body ILIKE $2)
       ORDER BY updated_at DESC LIMIT $3`,
      [workspaceId, pattern, limit],
    );
    const stats = await db.query<Record<string, string | number>>(
      `SELECT
         (SELECT count(*) FROM tasks WHERE workspace_id = $1 AND deleted_at IS NULL) AS tasks,
         (SELECT count(*) FROM tasks WHERE workspace_id = $1 AND deleted_at IS NULL AND done) AS done,
         (SELECT count(*) FROM tasks WHERE workspace_id = $1 AND deleted_at IS NULL
            AND NOT done AND priority = 'high') AS open_high,
         (SELECT count(*) FROM notes WHERE workspace_id = $1 AND deleted_at IS NULL) AS notes`,
      [workspaceId],
    );
    const s = stats.rows[0]!;
    res.json({
      computed: 'server',
      query: q,
      results: [
        ...tasks.rows.map((row) => ({ entityType: 'task', entity: rowToEntity('task', row) })),
        ...notes.rows.map((row) => ({ entityType: 'note', entity: rowToEntity('note', row) })),
      ],
      stats: {
        tasks: Number(s.tasks),
        done: Number(s.done),
        openHighPriority: Number(s.open_high),
        notes: Number(s.notes),
      },
      tookMs: Math.round((performance.now() - started) * 100) / 100,
    });
  });
  return r;
}
