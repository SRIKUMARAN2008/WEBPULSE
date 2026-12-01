import {
  SyncPushRequestSchema,
  type Change,
  type EntityType,
  type SyncPullResponse,
  type SyncPushResponse,
} from '@webpulse/core';
import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { workspaceOf } from '../middleware/auth.js';
import { applyOps, getEntity } from '../services/entities.js';

const PullQuerySchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

export function syncRoutes(db: Db): Router {
  const r = Router();

  /**
   * Applies a batch of ops in one transaction. Gzip bodies (Content-Encoding: gzip) are inflated
   * by the JSON parser before this runs.
   */
  r.post('/push', async (req, res) => {
    const { ops } = SyncPushRequestSchema.parse(req.body);
    const workspaceId = workspaceOf(req);
    const results = await db.transaction((tx) => applyOps(tx, workspaceId, ops));
    const body: SyncPushResponse = { results, serverTime: Date.now() };
    res.json(body);
  });

  /** Changes after `since` (a change_log cursor), latest state per entity, oldest first. */
  r.get('/pull', async (req, res) => {
    const { since, limit } = PullQuerySchema.parse(req.query);
    const workspaceId = workspaceOf(req);
    const { rows } = await db.query<{
      seq: string | number;
      entity_type: EntityType;
      entity_id: string;
    }>(
      `SELECT seq, entity_type, entity_id FROM change_log
       WHERE workspace_id = $1 AND seq > $2 ORDER BY seq LIMIT $3`,
      [workspaceId, since, limit + 1],
    );
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);

    // Latest change per entity within the page.
    const latest = new Map<string, { seq: number; type: EntityType; id: string }>();
    for (const row of page) {
      latest.set(`${row.entity_type}:${row.entity_id}`, {
        seq: Number(row.seq),
        type: row.entity_type,
        id: row.entity_id,
      });
    }
    const changes: Change[] = [];
    for (const c of latest.values()) {
      const entity = await getEntity(db, workspaceId, c.type, c.id);
      if (entity) changes.push({ seq: c.seq, entityType: c.type, entity });
    }
    changes.sort((a, b) => a.seq - b.seq);
    const last = page[page.length - 1];
    const body: SyncPullResponse = { changes, cursor: last ? Number(last.seq) : since, hasMore };
    res.json(body);
  });

  return r;
}
