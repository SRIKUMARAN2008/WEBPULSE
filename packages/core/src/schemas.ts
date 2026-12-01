import { z } from 'zod';

export const ENTITY_TYPES = ['task', 'note'] as const;
export const EntityTypeSchema = z.enum(ENTITY_TYPES);
export type EntityType = z.infer<typeof EntityTypeSchema>;

export const TaskFieldsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  done: z.boolean(),
  priority: z.enum(['low', 'normal', 'high']),
});
export type TaskFields = z.infer<typeof TaskFieldsSchema>;

export const NoteFieldsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().max(20_000),
});
export type NoteFields = z.infer<typeof NoteFieldsSchema>;

export const TASK_DEFAULTS: TaskFields = {
  title: 'Untitled task',
  done: false,
  priority: 'normal',
};
export const NOTE_DEFAULTS: NoteFields = { title: 'Untitled note', body: '' };

/** Fields every stored entity has, whatever its type. */
const EntityMetaSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().min(1),
  updatedAt: z.string(),
  deletedAt: z.string().nullable(),
});

export const TaskSchema = EntityMetaSchema.merge(TaskFieldsSchema);
export type Task = z.infer<typeof TaskSchema>;
export const NoteSchema = EntityMetaSchema.merge(NoteFieldsSchema);
export type Note = z.infer<typeof NoteSchema>;

export type Entity = Task | Note;

export const FIELD_SCHEMAS = {
  task: TaskFieldsSchema,
  note: NoteFieldsSchema,
} as const;

export const OP_TYPES = ['create', 'update', 'delete'] as const;
export type OpType = (typeof OP_TYPES)[number];

/** A write as sent to the server. `opId` is the idempotency key. */
export const OperationSchema = z
  .object({
    opId: z.string().uuid(),
    entityType: EntityTypeSchema,
    entityId: z.string().uuid(),
    type: z.enum(OP_TYPES),
    /** Fields to set. Full fields for create (defaults fill gaps), partial for update, empty for delete. */
    payload: z.record(z.unknown()).default({}),
    /** Version the client based this write on: 0 for create. */
    baseVersion: z.number().int().min(0),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type Operation = z.infer<typeof OperationSchema>;

export const SyncPushRequestSchema = z.object({
  ops: z.array(OperationSchema).min(1).max(200),
});
export type SyncPushRequest = z.infer<typeof SyncPushRequestSchema>;

export const OP_RESULT_STATUSES = ['applied', 'conflict', 'rejected'] as const;
export type OpResultStatus = (typeof OP_RESULT_STATUSES)[number];

export interface OpResult {
  opId: string;
  status: OpResultStatus;
  /** True when this op had already been processed and the stored result was returned. */
  replayed: boolean;
  entityType: EntityType;
  entityId: string;
  /** Server state of the entity after the op (or, on conflict, the current server state). */
  entity: Entity | null;
  error?: string;
}

export interface SyncPushResponse {
  results: OpResult[];
  serverTime: number;
}

export interface Change {
  seq: number;
  entityType: EntityType;
  entity: Entity;
}

export interface SyncPullResponse {
  changes: Change[];
  cursor: number;
  hasMore: boolean;
}

/** Network conditions injected by the server for one simulation session. */
export const SimProfileSchema = z.object({
  /** Added latency (ms). */
  latencyMs: z.number().min(0).max(30_000),
  /** +/- uniform jitter around latencyMs (ms). */
  jitterMs: z.number().min(0).max(10_000),
  /** Probability of an HTTP 503. */
  failureRate: z.number().min(0).max(1),
  /** Probability of hanging past any reasonable client timeout. */
  timeoutRate: z.number().min(0).max(1),
  /** Destroy every socket: a hard disconnection. */
  offline: z.boolean(),
});
export type SimProfile = z.infer<typeof SimProfileSchema>;

export const ScenarioPhaseSchema = z.object({
  name: z.string().min(1).max(60),
  durationMs: z.number().int().min(100).max(600_000),
  from: SimProfileSchema,
  /** When set, numeric fields interpolate linearly from `from` to `to` across the phase. */
  to: SimProfileSchema.optional(),
});
export type ScenarioPhase = z.infer<typeof ScenarioPhaseSchema>;

export const ScenarioSchema = z.object({
  name: z.string().min(1).max(60),
  description: z.string().max(300).default(''),
  phases: z.array(ScenarioPhaseSchema).min(1).max(20),
});
export type Scenario = z.infer<typeof ScenarioSchema>;
