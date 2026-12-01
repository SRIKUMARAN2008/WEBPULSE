import {
  NOTE_DEFAULTS,
  NoteFieldsSchema,
  TASK_DEFAULTS,
  TaskFieldsSchema,
  type EntityType,
  type NoteFields,
  type Operation,
  type TaskFields,
} from '@webpulse/core';
import { openWebPulseDb, STORE_FOR, type LocalEntity } from './db';
import { reloadEntities } from './entities';
import { afterLocalWrite, prepareOp, refreshOps } from './sync';

/**
 * Local-first writes: the entity change and its sync op are written to IndexedDB in one
 * transaction, so the UI never waits on the network and a crash can't separate the two.
 */
async function commit(
  type: EntityType,
  local: LocalEntity,
  op: Omit<Operation, 'opId' | 'createdAt'>,
) {
  const db = await openWebPulseDb();
  const queued = prepareOp({ ...op, opId: crypto.randomUUID(), createdAt: Date.now() });
  const tx = db.transaction([STORE_FOR[type], 'ops'], 'readwrite');
  await Promise.all([
    tx.objectStore(STORE_FOR[type]).put(local as never),
    tx.objectStore('ops').put(queued),
    tx.done,
  ]);
  await reloadEntities();
  await refreshOps();
  afterLocalWrite();
}

async function getLocal(type: EntityType, id: string): Promise<LocalEntity> {
  const db = await openWebPulseDb();
  const local = (await db.get(STORE_FOR[type], id)) as LocalEntity | undefined;
  if (!local || local.deletedAt) throw new Error(`${type} not found`);
  return local;
}

const now = () => new Date().toISOString();

export async function createEntity(type: 'task', fields: Partial<TaskFields>): Promise<string>;
export async function createEntity(type: 'note', fields: Partial<NoteFields>): Promise<string>;
export async function createEntity(
  type: EntityType,
  fields: Partial<TaskFields> | Partial<NoteFields>,
): Promise<string> {
  const values =
    type === 'task'
      ? TaskFieldsSchema.parse({ ...TASK_DEFAULTS, ...fields })
      : NoteFieldsSchema.parse({ ...NOTE_DEFAULTS, ...fields });
  const id = crypto.randomUUID();
  const local = {
    ...values,
    id,
    version: 1,
    syncedVersion: 0,
    updatedAt: now(),
    deletedAt: null,
  } as LocalEntity;
  await commit(type, local, {
    entityType: type,
    entityId: id,
    type: 'create',
    payload: values,
    baseVersion: 0,
  });
  return id;
}

export async function updateEntity(
  type: EntityType,
  id: string,
  patch: Partial<TaskFields> | Partial<NoteFields>,
): Promise<void> {
  const local = await getLocal(type, id);
  const schema = type === 'task' ? TaskFieldsSchema.partial() : NoteFieldsSchema.partial();
  const clean = schema.parse(patch) as Record<string, unknown>;
  if (Object.keys(clean).length === 0) return;
  await commit(
    type,
    { ...local, ...clean, version: local.version + 1, updatedAt: now() } as LocalEntity,
    { entityType: type, entityId: id, type: 'update', payload: clean, baseVersion: local.version },
  );
}

export async function deleteEntity(type: EntityType, id: string): Promise<void> {
  const local = await getLocal(type, id);
  await commit(
    type,
    { ...local, version: local.version + 1, updatedAt: now(), deletedAt: now() },
    { entityType: type, entityId: id, type: 'delete', payload: {}, baseVersion: local.version },
  );
}
