import type { Entity, EntityType, Operation } from '../schemas.js';

export const QUEUED_OP_STATUSES = [
  'pending',
  'inflight',
  'acked',
  'failed',
  'conflict',
  'discarded',
] as const;
export type QueuedOpStatus = (typeof QUEUED_OP_STATUSES)[number];

/** An operation plus its client-side delivery state. */
export interface QueuedOp extends Operation {
  /** Local, monotonically increasing enqueue order. Ops are always sent in this order. */
  seq: number;
  status: QueuedOpStatus;
  /** Delivery attempts that ended in a network error. */
  retryCount: number;
  /** True once the op has been handed to the transport at least once. */
  sent: boolean;
  lastError: string | null;
  ackedAt: number | null;
  /** Server state returned with a conflict, used by the Sync Center. */
  serverEntity: Entity | null;
  /** True if the server acknowledged it as a replay of an earlier delivery. */
  replayed: boolean;
}

/** Persistence for the op queue. IndexedDB in the browser, in-memory in tests and the bench. */
export interface QueueStore {
  all(): Promise<QueuedOp[]>;
  putMany(ops: QueuedOp[]): Promise<void>;
  delete(opIds: string[]): Promise<void>;
}

export const entityKey = (type: EntityType, id: string): string => `${type}:${id}`;

export class MemoryQueueStore implements QueueStore {
  private readonly ops = new Map<string, QueuedOp>();

  async all(): Promise<QueuedOp[]> {
    return [...this.ops.values()].map((op) => ({ ...op }));
  }

  async putMany(ops: QueuedOp[]): Promise<void> {
    for (const op of ops) this.ops.set(op.opId, { ...op });
  }

  async delete(opIds: string[]): Promise<void> {
    for (const id of opIds) this.ops.delete(id);
  }
}
