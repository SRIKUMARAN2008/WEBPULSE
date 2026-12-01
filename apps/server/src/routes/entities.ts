import { randomUUID } from 'node:crypto';
import type { EntityType, Operation, OpResult } from '@webpulse/core';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { HttpError } from '../lib/http.js';
import { workspaceOf } from '../middleware/auth.js';
import { applyOps, getEntity, listEntities } from '../services/entities.js';

const IdSchema = z.string().uuid();
const IdempotencyKeySchema = z.string().uuid().optional();
const VersionSchema = z.coerce.number().int().min(1).optional();

function sendResult(res: Response, result: OpResult, createdStatus = 200): void {
  if (result.status === 'applied') {
    res
      .status(createdStatus)
      .set('X-WebPulse-Replayed', String(result.replayed))
      .json(result.entity);
  } else if (result.status === 'conflict') {
    res.status(409).json({ error: result.error, entity: result.entity });
  } else {
    const notFound = result.error === 'entity not found';
    res.status(notFound ? 404 : 400).json({ error: result.error });
  }
}

/**
 * Plain REST CRUD for tasks or notes. Writes go through the same applyOps path as sync, so
 * they are versioned, logged and idempotent (send an Idempotency-Key header to make retries safe).
 */
export function entityRoutes(db: Db, type: EntityType): Router {
  const r = Router();

  const write = async (
    workspaceId: string,
    idempotencyKey: unknown,
    op: Omit<Operation, 'opId' | 'createdAt'>,
  ): Promise<OpResult> => {
    const opId = IdempotencyKeySchema.parse(idempotencyKey) ?? randomUUID();
    const [result] = await db.transaction((tx) =>
      applyOps(tx, workspaceId, [{ ...op, opId, createdAt: Date.now() }]),
    );
    return result!;
  };

  /** baseVersion from the body/query, or the current version (last write wins) when omitted. */
  const resolveBase = async (workspaceId: string, id: string, given: number | undefined) => {
    if (given !== undefined) return given;
    const current = await getEntity(db, workspaceId, type, id);
    if (!current) throw new HttpError(404, 'entity not found');
    return current.version;
  };

  r.get('/', async (req, res) => {
    res.json(await listEntities(db, workspaceOf(req), type));
  });

  r.get('/:id', async (req, res) => {
    const entity = await getEntity(db, workspaceOf(req), type, IdSchema.parse(req.params.id));
    if (!entity || entity.deletedAt) throw new HttpError(404, 'entity not found');
    res.json(entity);
  });

  r.post('/', async (req, res) => {
    const body = z
      .object({ id: IdSchema.optional() })
      .passthrough()
      .parse(req.body ?? {});
    const { id, ...payload } = body;
    const result = await write(workspaceOf(req), req.get('idempotency-key'), {
      entityType: type,
      entityId: id ?? randomUUID(),
      type: 'create',
      payload,
      baseVersion: 0,
    });
    sendResult(res, result, 201);
  });

  r.patch('/:id', async (req, res) => {
    const id = IdSchema.parse(req.params.id);
    const body = z
      .object({ baseVersion: VersionSchema })
      .passthrough()
      .parse(req.body ?? {});
    const { baseVersion, ...payload } = body;
    const workspaceId = workspaceOf(req);
    const result = await write(workspaceId, req.get('idempotency-key'), {
      entityType: type,
      entityId: id,
      type: 'update',
      payload,
      baseVersion: await resolveBase(workspaceId, id, baseVersion),
    });
    sendResult(res, result);
  });

  r.delete('/:id', async (req, res) => {
    const id = IdSchema.parse(req.params.id);
    const baseVersion = VersionSchema.parse(req.query.baseVersion);
    const workspaceId = workspaceOf(req);
    const result = await write(workspaceId, req.get('idempotency-key'), {
      entityType: type,
      entityId: id,
      type: 'delete',
      payload: {},
      baseVersion: await resolveBase(workspaceId, id, baseVersion),
    });
    sendResult(res, result);
  });

  return r;
}
