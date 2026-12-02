import type { Rng } from '../rng.js';
import type { Entity, EntityType, Operation, OpResult } from '../schemas.js';
import { backoffDelay, DEFAULT_BACKOFF, type BackoffConfig } from './backoff.js';
import { entityKey, type QueuedOp, type QueuedOpStatus, type QueueStore } from './store.js';

/** Sends a batch of ops. Must throw on a network error, timeout or non-2xx response. */
export interface SyncTransport {
  push(ops: Operation[], options: { compress: boolean }): Promise<OpResult[]>;
}

export interface SyncEngineOptions {
  store: QueueStore;
  transport: SyncTransport;
  now?: () => number;
  rng?: Rng;
  backoff?: BackoffConfig;
  /** Acked/discarded ops kept for the Sync Center before the oldest are pruned. */
  keepFinished?: number;
  /**
   * Upper bound on a batch's serialized size (UTF-8 bytes of the ops). Keeps a long offline
   * backlog of large notes under the server's body limit, so a push can't fail on size forever.
   */
  maxBatchBytes?: number;
  newId?: () => string;
  /** Called for every server result, so the caller can update local entity state. */
  onResult?: (op: QueuedOp, result: OpResult) => void | Promise<void>;
}

export interface RunOptions {
  batchSize: number;
  compress: boolean;
}

export interface SyncRunReport {
  sent: number;
  applied: number;
  replayed: number;
  conflicts: number;
  rejected: number;
  /** Ops sent but missing from the response; they return to pending. */
  unanswered: number;
  networkError: string | null;
  /** Why nothing was sent, when nothing was. */
  skipped: 'busy' | 'backoff' | 'empty' | null;
}

export type ConflictResolution =
  | { kind: 'keep-server' }
  | { kind: 'keep-mine' }
  | { kind: 'merge'; payload: Record<string, unknown> };

export interface ResolutionOutcome {
  /** The new op that carries the user's choice to the server, if one was needed. */
  op: QueuedOp | null;
  /** Server state to adopt locally (keep-server). */
  serverEntity: Entity | null;
  discarded: number;
}

const UNSETTLED: ReadonlySet<QueuedOpStatus> = new Set([
  'pending',
  'inflight',
  'conflict',
  'failed',
]);
const BLOCKING: ReadonlySet<QueuedOpStatus> = new Set(['conflict', 'failed']);

/** Well under the server's 512 KB JSON body limit, leaving room for the request envelope. */
export const DEFAULT_MAX_BATCH_BYTES = 256 * 1024;

/** UTF-8 byte length without relying on TextEncoder (keeps the core free of runtime globals). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      bytes += 4; // surrogate pair: one 4-byte code point
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function defaultId(): string {
  return (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();
}

const emptyReport = (skipped: SyncRunReport['skipped']): SyncRunReport => ({
  sent: 0,
  applied: 0,
  replayed: 0,
  conflicts: 0,
  rejected: 0,
  unanswered: 0,
  networkError: null,
  skipped,
});

/**
 * Persistent, ordered, idempotent write queue.
 *
 * - Ops are sent in enqueue order. Every op keeps its opId across retries, so a replay after a
 *   lost response is answered from the server's idempotency table instead of applied twice.
 * - A network error never drops an op: it returns to pending and the engine backs off.
 * - Once an op for an entity conflicts or is rejected, later ops for that entity are held until
 *   the user resolves it, so nothing is silently overwritten.
 */
export class SyncEngine {
  private readonly store: QueueStore;
  private readonly transport: SyncTransport;
  private readonly now: () => number;
  private readonly rng: Rng;
  private readonly backoffConfig: BackoffConfig;
  private readonly keepFinished: number;
  private readonly maxBatchBytes: number;
  private readonly newId: () => string;
  private readonly onResult: SyncEngineOptions['onResult'];
  private seq = 0;
  private running = false;
  private consecutiveFailures = 0;
  private notBefore = 0;

  constructor(options: SyncEngineOptions) {
    this.store = options.store;
    this.transport = options.transport;
    this.now = options.now ?? Date.now;
    this.rng = options.rng ?? Math.random;
    this.backoffConfig = options.backoff ?? DEFAULT_BACKOFF;
    this.keepFinished = options.keepFinished ?? 500;
    this.maxBatchBytes = options.maxBatchBytes ?? DEFAULT_MAX_BATCH_BYTES;
    this.newId = options.newId ?? defaultId;
    this.onResult = options.onResult;
  }

  /** Call once at startup: ops left inflight by a crash or reload go back to pending. */
  async init(): Promise<number> {
    const ops = await this.store.all();
    this.seq = ops.reduce((m, op) => Math.max(m, op.seq), 0);
    const interrupted = ops.filter((op) => op.status === 'inflight');
    await this.store.putMany(interrupted.map((op) => ({ ...op, status: 'pending' as const })));
    return interrupted.length;
  }

  /** Earliest time the next run may send, after backoff. */
  get nextAttemptAt(): number {
    return this.notBefore;
  }

  get failureStreak(): number {
    return this.consecutiveFailures;
  }

  /**
   * Builds the queued form of an op (assigning its sequence number) without persisting it, so a
   * caller can write it in the same storage transaction as the local entity change.
   */
  prepare(op: Operation): QueuedOp {
    return {
      ...op,
      seq: ++this.seq,
      status: 'pending',
      retryCount: 0,
      sent: false,
      lastError: null,
      ackedAt: null,
      serverEntity: null,
      replayed: false,
    };
  }

  async enqueue(op: Operation): Promise<QueuedOp> {
    const queued = this.prepare(op);
    await this.store.putMany([queued]);
    return queued;
  }

  /** Lets the next run go immediately (e.g. after the network comes back). */
  clearBackoff(): void {
    this.notBefore = 0;
  }

  async list(): Promise<QueuedOp[]> {
    return (await this.store.all()).sort((a, b) => a.seq - b.seq);
  }

  async counts(): Promise<Record<QueuedOpStatus, number>> {
    const counts: Record<QueuedOpStatus, number> = {
      pending: 0,
      inflight: 0,
      acked: 0,
      failed: 0,
      conflict: 0,
      discarded: 0,
    };
    for (const op of await this.store.all()) counts[op.status]++;
    return counts;
  }

  /** Ops that are not yet confirmed by the server (what the UI shows as "pending"). */
  async unsettledCount(): Promise<number> {
    return (await this.store.all()).filter((op) => UNSETTLED.has(op.status)).length;
  }

  /**
   * Ops eligible to send now, in order, honouring per-entity blocking. A batch stops at
   * `batchSize` ops or `maxBatchBytes` of serialized ops, whichever comes first; it always
   * holds at least one op, so an op larger than the budget still goes out on its own.
   */
  async selectBatch(batchSize: number): Promise<QueuedOp[]> {
    const ops = await this.list();
    const blocked = new Set<string>();
    const batch: QueuedOp[] = [];
    let bytes = 0;
    for (const op of ops) {
      const key = entityKey(op.entityType, op.entityId);
      if (BLOCKING.has(op.status) || op.status === 'inflight') {
        blocked.add(key);
        continue;
      }
      if (op.status !== 'pending') continue;
      if (blocked.has(key)) continue;
      if (batch.length >= batchSize) break;
      const size = utf8Length(JSON.stringify(toOperation(op)));
      if (batch.length > 0 && bytes + size > this.maxBatchBytes) break;
      bytes += size;
      batch.push(op);
    }
    return batch;
  }

  /** Sends one batch. Safe to call on a timer: overlapping calls return `busy`. */
  async runOnce(options: RunOptions): Promise<SyncRunReport> {
    if (this.running) return emptyReport('busy');
    if (this.now() < this.notBefore) return emptyReport('backoff');
    this.running = true;
    try {
      return await this.sendBatch(options);
    } finally {
      this.running = false;
    }
  }

  /** Runs batches until the queue has nothing sendable or a batch fails. */
  async drain(options: RunOptions, maxBatches = 1000): Promise<SyncRunReport[]> {
    const reports: SyncRunReport[] = [];
    for (let i = 0; i < maxBatches; i++) {
      const r = await this.runOnce(options);
      reports.push(r);
      if (r.sent === 0 || r.networkError) break;
    }
    return reports;
  }

  private async sendBatch(options: RunOptions): Promise<SyncRunReport> {
    const batch = await this.selectBatch(Math.max(1, options.batchSize));
    if (batch.length === 0) return emptyReport('empty');

    const inflight = batch.map((op) => ({ ...op, status: 'inflight' as const, sent: true }));
    await this.store.putMany(inflight);

    let results: OpResult[];
    try {
      results = await this.transport.push(inflight.map(toOperation), {
        compress: options.compress,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.store.putMany(
        inflight.map((op) => ({
          ...op,
          status: 'pending' as const,
          retryCount: op.retryCount + 1,
          lastError: message,
        })),
      );
      this.consecutiveFailures++;
      this.notBefore =
        this.now() + backoffDelay(this.consecutiveFailures - 1, this.rng, this.backoffConfig);
      return { ...emptyReport(null), sent: batch.length, networkError: message };
    }

    this.consecutiveFailures = 0;
    this.notBefore = 0;
    const byId = new Map(results.map((r) => [r.opId, r]));
    const report = { ...emptyReport(null), sent: batch.length };
    const updated: QueuedOp[] = [];
    for (const op of inflight) {
      const result = byId.get(op.opId);
      if (!result) {
        report.unanswered++;
        updated.push({ ...op, status: 'pending', lastError: 'no result returned for op' });
        continue;
      }
      if (result.replayed) report.replayed++;
      if (result.status === 'applied') {
        report.applied++;
        updated.push({
          ...op,
          status: 'acked',
          ackedAt: this.now(),
          lastError: null,
          replayed: result.replayed,
        });
      } else if (result.status === 'conflict') {
        report.conflicts++;
        updated.push({
          ...op,
          status: 'conflict',
          serverEntity: result.entity,
          lastError: result.error ?? 'version conflict',
        });
      } else {
        report.rejected++;
        updated.push({ ...op, status: 'failed', lastError: result.error ?? 'rejected by server' });
      }
    }
    await this.store.putMany(updated);
    if (this.onResult) {
      for (const op of updated) {
        const result = byId.get(op.opId);
        if (result) await this.onResult(op, result);
      }
    }
    await this.prune();
    return report;
  }

  /** Puts a failed op back in the queue. */
  async retry(opId: string): Promise<void> {
    const op = (await this.store.all()).find((o) => o.opId === opId);
    if (!op || op.status !== 'failed') return;
    await this.store.putMany([{ ...op, status: 'pending', lastError: null }]);
    this.notBefore = 0;
  }

  /**
   * Resolves a conflict (or a rejected op) for one entity. Every unsettled op for the entity is
   * discarded and, unless the server version wins, replaced by a single op rebased on the
   * server's current version.
   */
  async resolve(
    entityType: EntityType,
    entityId: string,
    resolution: ConflictResolution,
  ): Promise<ResolutionOutcome> {
    const ops = (await this.list()).filter(
      (op) =>
        op.entityType === entityType &&
        op.entityId === entityId &&
        op.status !== 'acked' &&
        op.status !== 'discarded',
    );
    if (ops.some((op) => op.status === 'inflight')) {
      throw new Error('cannot resolve while a sync for this entity is in flight');
    }
    const conflicted = [...ops].reverse().find((op) => op.status === 'conflict');
    const serverEntity = conflicted?.serverEntity ?? null;

    await this.store.putMany(ops.map((op) => ({ ...op, status: 'discarded' as const })));
    const outcome: ResolutionOutcome = { op: null, serverEntity: null, discarded: ops.length };

    if (resolution.kind === 'keep-server') {
      outcome.serverEntity = serverEntity;
      return outcome;
    }

    const last = ops[ops.length - 1];
    const wantsDelete = last?.type === 'delete';
    const payload =
      resolution.kind === 'merge'
        ? resolution.payload
        : Object.assign({}, ...ops.filter((op) => op.type !== 'delete').map((op) => op.payload));

    let op: Operation | null;
    if (wantsDelete) {
      op =
        serverEntity && serverEntity.deletedAt === null
          ? this.makeOp(entityType, entityId, 'delete', {}, serverEntity.version)
          : null;
    } else if (serverEntity) {
      op = this.makeOp(entityType, entityId, 'update', payload, serverEntity.version);
    } else {
      op = this.makeOp(entityType, entityId, 'create', payload, 0);
    }
    if (op) outcome.op = await this.enqueue(op);
    this.notBefore = 0;
    return outcome;
  }

  private makeOp(
    entityType: EntityType,
    entityId: string,
    type: Operation['type'],
    payload: Record<string, unknown>,
    baseVersion: number,
  ): Operation {
    return {
      opId: this.newId(),
      entityType,
      entityId,
      type,
      payload,
      baseVersion,
      createdAt: this.now(),
    };
  }

  /** Keeps the newest `keepFinished` acked/discarded ops; never touches unsettled ones. */
  private async prune(): Promise<void> {
    const finished = (await this.list()).filter(
      (op) => op.status === 'acked' || op.status === 'discarded',
    );
    const excess = finished.length - this.keepFinished;
    if (excess > 0) await this.store.delete(finished.slice(0, excess).map((op) => op.opId));
  }
}

export function toOperation(op: QueuedOp): Operation {
  return {
    opId: op.opId,
    entityType: op.entityType,
    entityId: op.entityId,
    type: op.type,
    payload: op.payload,
    baseVersion: op.baseVersion,
    createdAt: op.createdAt,
  };
}
