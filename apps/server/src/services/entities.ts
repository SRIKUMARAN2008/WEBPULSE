import {
  FIELD_SCHEMAS,
  NOTE_DEFAULTS,
  TASK_DEFAULTS,
  type Entity,
  type EntityType,
  type Operation,
  type OpResult,
} from '@webpulse/core';
import type { Queryable } from '../db/client.js';
import { toIso, toIsoOrNull } from '../lib/http.js';

interface TableInfo {
  table: 'tasks' | 'notes';
  fields: readonly string[];
  defaults: Record<string, unknown>;
}

export const TABLES: Record<EntityType, TableInfo> = {
  task: { table: 'tasks', fields: ['title', 'done', 'priority'], defaults: TASK_DEFAULTS },
  note: { table: 'notes', fields: ['title', 'body'], defaults: NOTE_DEFAULTS },
};

type Row = Record<string, unknown>;

export function rowToEntity(type: EntityType, row: Row): Entity {
  const base = {
    id: String(row.id),
    version: Number(row.version),
    updatedAt: toIso(row.updated_at),
    deletedAt: toIsoOrNull(row.deleted_at),
  };
  if (type === 'task') {
    return {
      ...base,
      title: String(row.title),
      done: Boolean(row.done),
      priority: row.priority as 'low' | 'normal' | 'high',
    };
  }
  return { ...base, title: String(row.title), body: String(row.body) };
}

export async function getEntity(
  db: Queryable,
  workspaceId: string,
  type: EntityType,
  id: string,
  forUpdate = false,
): Promise<Entity | null> {
  const { table } = TABLES[type];
  const { rows } = await db.query<Row>(
    `SELECT * FROM ${table} WHERE workspace_id = $1 AND id = $2${forUpdate ? ' FOR UPDATE' : ''}`,
    [workspaceId, id],
  );
  return rows[0] ? rowToEntity(type, rows[0]) : null;
}

export async function listEntities(
  db: Queryable,
  workspaceId: string,
  type: EntityType,
): Promise<Entity[]> {
  const { table } = TABLES[type];
  const { rows } = await db.query<Row>(
    `SELECT * FROM ${table} WHERE workspace_id = $1 AND deleted_at IS NULL
     ORDER BY updated_at DESC, id`,
    [workspaceId],
  );
  return rows.map((r) => rowToEntity(type, r));
}

function pickFields(payload: Record<string, unknown>, fields: readonly string[]) {
  return Object.fromEntries(Object.entries(payload).filter(([k]) => fields.includes(k)));
}

function fieldsOf(entity: Entity, fields: readonly string[]): Record<string, unknown> {
  return pickFields(entity as unknown as Record<string, unknown>, fields);
}

/** Validates fields with the shared Zod schema; returns an error message or the clean values. */
function validate(
  type: EntityType,
  values: Record<string, unknown>,
): { ok: true; values: Record<string, unknown> } | { ok: false; error: string } {
  const parsed = FIELD_SCHEMAS[type].safeParse(values);
  if (parsed.success) return { ok: true, values: parsed.data };
  return {
    ok: false,
    error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
  };
}

async function writeRow(
  tx: Queryable,
  workspaceId: string,
  type: EntityType,
  id: string,
  values: Record<string, unknown>,
  version: number,
  deleted: boolean,
  insert: boolean,
): Promise<Entity> {
  const { table, fields } = TABLES[type];
  const vals = fields.map((f) => values[f]);
  let rows: Row[];
  if (insert) {
    const cols = ['workspace_id', 'id', ...fields, 'version', 'updated_at', 'deleted_at'];
    const params = cols.map((_, i) => `$${i + 1}`);
    params[cols.length - 2] = 'clock_timestamp()';
    params[cols.length - 1] = 'NULL';
    ({ rows } = await tx.query<Row>(
      `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${params.join(', ')}) RETURNING *`,
      [workspaceId, id, ...vals, version].slice(0, cols.length - 2),
    ));
  } else {
    const sets = fields.map((f, i) => `${f} = $${i + 3}`);
    ({ rows } = await tx.query<Row>(
      `UPDATE ${table} SET ${sets.join(', ')}, version = $${fields.length + 3},
         updated_at = clock_timestamp(), deleted_at = ${deleted ? 'COALESCE(deleted_at, now())' : 'NULL'}
       WHERE workspace_id = $1 AND id = $2 RETURNING *`,
      [workspaceId, id, ...vals, version],
    ));
  }
  return rowToEntity(type, rows[0]!);
}

/**
 * Applies one operation inside the caller's transaction.
 * - Idempotent: an opId seen before returns its stored result with replayed = true.
 * - Optimistic concurrency: update/delete need baseVersion to equal the current version.
 * - Every applied write is appended to change_log for pull-based sync.
 */
export async function applyOp(
  tx: Queryable,
  workspaceId: string,
  op: Operation,
  blockedReason: string | null = null,
): Promise<OpResult> {
  const seen = await tx.query<{ result: OpResult }>(
    'SELECT result FROM processed_ops WHERE workspace_id = $1 AND op_id = $2',
    [workspaceId, op.opId],
  );
  if (seen.rows[0]) return { ...seen.rows[0].result, replayed: true };

  const { fields, defaults } = TABLES[op.entityType];
  const current = await getEntity(tx, workspaceId, op.entityType, op.entityId, true);
  const base = { opId: op.opId, replayed: false, entityType: op.entityType, entityId: op.entityId };
  let result: OpResult;

  if (blockedReason) {
    result = { ...base, status: 'conflict', entity: current, error: blockedReason };
  } else if (op.type === 'create') {
    if (current) {
      result = { ...base, status: 'conflict', entity: current, error: 'entity already exists' };
    } else {
      const v = validate(op.entityType, { ...defaults, ...pickFields(op.payload, fields) });
      result = v.ok
        ? {
            ...base,
            status: 'applied',
            entity: await writeRow(
              tx,
              workspaceId,
              op.entityType,
              op.entityId,
              v.values,
              1,
              false,
              true,
            ),
          }
        : { ...base, status: 'rejected', entity: null, error: v.error };
    }
  } else if (!current) {
    result = { ...base, status: 'rejected', entity: null, error: 'entity not found' };
  } else if (current.version !== op.baseVersion) {
    result = {
      ...base,
      status: 'conflict',
      entity: current,
      error: `version conflict: based on v${op.baseVersion}, server has v${current.version}`,
    };
  } else {
    const merged =
      op.type === 'delete'
        ? fieldsOf(current, fields)
        : { ...fieldsOf(current, fields), ...pickFields(op.payload, fields) };
    const v = validate(op.entityType, merged);
    result = v.ok
      ? {
          ...base,
          status: 'applied',
          entity: await writeRow(
            tx,
            workspaceId,
            op.entityType,
            op.entityId,
            v.values,
            current.version + 1,
            op.type === 'delete',
            false,
          ),
        }
      : { ...base, status: 'rejected', entity: null, error: v.error };
  }

  if (result.status === 'applied' && result.entity) {
    await tx.query(
      `INSERT INTO change_log (workspace_id, entity_type, entity_id, version, op)
       VALUES ($1, $2, $3, $4, $5)`,
      [workspaceId, op.entityType, op.entityId, result.entity.version, op.type],
    );
  }
  await tx.query(
    'INSERT INTO processed_ops (workspace_id, op_id, result) VALUES ($1, $2, $3::jsonb)',
    [workspaceId, op.opId, JSON.stringify(result)],
  );
  return result;
}

/**
 * Applies a batch in order. Once an op for an entity conflicts or is rejected, later ops for that
 * entity in the batch are refused as conflicts, so they can't overwrite another device's change.
 */
export async function applyOps(
  tx: Queryable,
  workspaceId: string,
  ops: readonly Operation[],
): Promise<OpResult[]> {
  const blocked = new Set<string>();
  const results: OpResult[] = [];
  for (const op of ops) {
    const key = `${op.entityType}:${op.entityId}`;
    const r = await applyOp(
      tx,
      workspaceId,
      op,
      blocked.has(key) ? 'blocked by an earlier conflict for this entity in the batch' : null,
    );
    if (r.status !== 'applied') blocked.add(key);
    results.push(r);
  }
  return results;
}
