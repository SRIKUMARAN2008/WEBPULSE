import {
  SyncEngine,
  type ConflictResolution,
  type EntityType,
  type Operation,
  type OpResult,
  type QueuedOp,
  type SyncPullResponse,
  type SyncPushResponse,
} from '@webpulse/core';
import { logEvent, patchSync, setOps, useApp } from '../stores/app';
import { getPolicy, setToken, transport } from './context';
import {
  deleteMeta,
  getMeta,
  IdbQueueStore,
  openWebPulseDb,
  setMeta,
  STORE_FOR,
  type Db,
  type LocalEntity,
} from './db';
import { adoptServerEntity, reloadEntities } from './entities';
import { DeferredError, RequestError } from './transport';

const LOCK_NAME = 'webpulse-sync';
const WORKSPACE_RETRY_MS = 5000;

let db: Db;
let engine: SyncEngine;
let running = false;
let nextDueAt = 0;
let lastWorkspaceAttempt = 0;

async function push(ops: Operation[], options: { compress: boolean }): Promise<OpResult[]> {
  try {
    const res = await transport.json<SyncPushResponse>('/api/sync/push', {
      method: 'POST',
      body: { ops },
      priority: 'critical',
      essential: true,
      compress: options.compress,
      timeoutMs: 10_000,
    });
    return res.results;
  } catch (err) {
    if (err instanceof RequestError && err.status === 401) {
      // The server no longer knows this workspace (e.g. its database was reset). Get a new one;
      // queued ops replay into it.
      setToken(null);
      await deleteMeta(db, 'token');
      patchSync({ workspaceReady: false });
      logEvent('warning', 'Workspace token rejected; creating a new workspace');
    }
    throw err;
  }
}

/** Updates the local copy with the server's state after an op is applied. */
async function onResult(op: QueuedOp, result: OpResult): Promise<void> {
  if (result.status !== 'applied' || !result.entity) return;
  const store = STORE_FOR[op.entityType];
  const local = (await db.get(store, op.entityId)) as LocalEntity | undefined;
  if (!local || result.entity.version >= local.version) {
    await adoptServerEntity(op.entityType, result.entity);
  } else {
    // More local edits are queued on top: keep them, just record what the server has confirmed.
    await db.put(store, {
      ...local,
      syncedVersion: Math.max(local.syncedVersion, result.entity.version),
    } as never);
  }
}

export async function refreshOps(): Promise<void> {
  setOps(await engine.list());
}

export async function initSync(): Promise<void> {
  db = await openWebPulseDb();
  engine = new SyncEngine({ store: new IdbQueueStore(db), transport: { push }, onResult });
  const recovered = await engine.init();
  if (recovered > 0) {
    logEvent('sync', `${recovered} interrupted op(s) returned to the queue after restart`);
  }
  const token = await getMeta(db, 'token');
  if (token) {
    setToken(token);
    patchSync({ workspaceReady: true });
  }
  await refreshOps();
}

export function prepareOp(op: Operation): QueuedOp {
  return engine.prepare(op);
}

async function ensureWorkspace(): Promise<boolean> {
  if (Date.now() - lastWorkspaceAttempt < WORKSPACE_RETRY_MS) return false;
  lastWorkspaceAttempt = Date.now();
  try {
    const res = await transport.json<{ workspaceId: string; token: string }>('/api/workspaces', {
      method: 'POST',
      auth: false,
      priority: 'critical',
      essential: true,
    });
    await setMeta(db, 'token', res.token);
    await setMeta(db, 'workspaceId', res.workspaceId);
    await setMeta(db, 'pullCursor', 0);
    setToken(res.token);
    patchSync({ workspaceReady: true });
    logEvent('sync', 'Workspace created on the server');
    return true;
  } catch {
    return false; // offline or degraded: local work continues and this is retried
  }
}

/**
 * Fetches changes made elsewhere. A routine pull is a background request: in DEGRADED and
 * RECOVERING the policy defers it so the weak link carries this device's writes first, and the
 * next sync round tries again. A forced pull (Sync now, cache warm-up) goes out as normal.
 */
async function pull(force: boolean): Promise<void> {
  const unsettled = new Set(
    useApp
      .getState()
      .ops.filter((op) => op.status !== 'acked' && op.status !== 'discarded')
      .map((op) => op.entityId),
  );
  let cursor = (await getMeta(db, 'pullCursor')) ?? 0;
  for (let page = 0; page < 5; page++) {
    const res = await transport.json<SyncPullResponse>(`/api/sync/pull?since=${cursor}`, {
      priority: force ? 'normal' : 'background',
    });
    for (const change of res.changes) {
      // Local edits waiting to sync win until they are acked or resolved.
      if (unsettled.has(change.entity.id)) continue;
      // The user may have edited this item while the pull was in flight: `unsettled` was taken
      // before that edit, so check the local copy itself. Adopting the older server state here
      // would roll back the edit and make its queued op conflict with itself.
      const local = (await db.get(STORE_FOR[change.entityType], change.entity.id)) as
        LocalEntity | undefined;
      if (local && local.version > local.syncedVersion) continue;
      await adoptServerEntity(change.entityType, change.entity);
    }
    cursor = res.cursor;
    await setMeta(db, 'pullCursor', cursor);
    if (!res.hasMore) break;
  }
  patchSync({ lastPullAt: Date.now() });
}

async function withLock(fn: () => Promise<void>): Promise<void> {
  // Only one tab syncs at a time; others skip this round.
  if (typeof navigator !== 'undefined' && navigator.locks) {
    await navigator.locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (lock) await fn();
    });
  } else {
    await fn();
  }
}

/**
 * One sync round, called on a short timer. Interval, batch size, compression and pausing all
 * come from the adaptation policy. `force` is the user's "Sync now".
 */
export async function syncTick(force = false): Promise<void> {
  if (running || !engine) return;
  const policy = getPolicy();
  if (!force && (policy?.syncPaused || Date.now() < nextDueAt)) return;
  running = true;
  try {
    if (!useApp.getState().sync.workspaceReady && !(await ensureWorkspace())) return;
    nextDueAt = Date.now() + (policy?.syncIntervalMs || 3000);
    if (force) engine.clearBackoff();
    await withLock(async () => {
      const report = await engine.runOnce({
        batchSize: policy?.syncBatchSize || 50,
        compress: policy?.compressPayloads ?? false,
      });
      if (report.sent > 0) {
        patchSync({
          lastRun: { ...report, t: Date.now() },
          ...(report.networkError ? {} : { lastSuccessAt: Date.now() }),
        });
        if (report.networkError) {
          logEvent(
            'warning',
            `Sync of ${report.sent} op(s) failed (${report.networkError}); kept in queue, retrying with backoff`,
          );
        } else {
          const parts = [`${report.applied} acked`];
          if (report.replayed) parts.push(`${report.replayed} replayed safely`);
          if (report.conflicts) parts.push(`${report.conflicts} conflict(s)`);
          if (report.rejected) parts.push(`${report.rejected} rejected`);
          logEvent('sync', `Synced ${report.sent} op(s): ${parts.join(', ')}`);
        }
      }
      if (!report.networkError) {
        try {
          await pull(force);
        } catch (err) {
          if (!(err instanceof DeferredError) && !(err instanceof RequestError)) throw err;
        }
      }
    });
    await reloadEntities();
  } finally {
    running = false;
    await refreshOps();
  }
}

/** Called after a local write: sync soon if the policy syncs frequently. */
export function afterLocalWrite(): void {
  const policy = getPolicy();
  if (policy && !policy.syncPaused && policy.syncIntervalMs <= 3000) nextDueAt = 0;
}

/** Called when connectivity returns: try straight away instead of waiting out a backoff. */
export function onReconnect(): void {
  engine?.clearBackoff();
  nextDueAt = 0;
}

export async function retryOp(opId: string): Promise<void> {
  await engine.retry(opId);
  await refreshOps();
  nextDueAt = 0;
}

export async function resolveConflict(
  type: EntityType,
  entityId: string,
  resolution: ConflictResolution,
): Promise<void> {
  const outcome = await engine.resolve(type, entityId, resolution);
  const store = STORE_FOR[type];
  if (resolution.kind === 'keep-server') {
    if (outcome.serverEntity) await adoptServerEntity(type, outcome.serverEntity);
    // The server never had it (e.g. a rejected create): drop the local copy too.
    else await db.delete(store, entityId);
  } else if (outcome.op) {
    const local = (await db.get(store, entityId)) as LocalEntity | undefined;
    const base = outcome.serverEntity ?? local;
    if (base) {
      const version = outcome.op.type === 'create' ? 1 : outcome.op.baseVersion + 1;
      const fields = resolution.kind === 'merge' ? resolution.payload : {};
      await db.put(store, {
        ...base,
        ...(local ?? {}),
        ...fields,
        version,
        deletedAt: outcome.op.type === 'delete' ? new Date().toISOString() : null,
      } as never);
    }
  }
  logEvent('sync', `Conflict on ${type} resolved: ${resolution.kind}`);
  await reloadEntities();
  await refreshOps();
  nextDueAt = 0;
}

/**
 * Demo helper for the Sync Center: changes an item directly on the server, the way another device
 * would, so a conflict can be shown on one machine. It bypasses this tab's queue and simulation.
 */
export async function editOnAnotherDevice(
  type: EntityType,
  entityId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await transport.json(`/api/${type === 'task' ? 'tasks' : 'notes'}/${entityId}`, {
    method: 'PATCH',
    body: patch,
    priority: 'critical',
    essential: true,
    simulate: false,
    record: false,
  });
  logEvent('info', `Another device changed this ${type} on the server`);
}
