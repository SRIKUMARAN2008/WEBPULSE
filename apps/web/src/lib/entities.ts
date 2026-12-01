import type { Entity, EntityType } from '@webpulse/core';
import { useApp } from '../stores/app';
import { openWebPulseDb, STORE_FOR, type LocalEntity, type LocalNote, type LocalTask } from './db';

const byUpdatedDesc = (a: LocalEntity, b: LocalEntity) =>
  b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);

/** Reloads tasks and notes (excluding soft-deleted) from IndexedDB into the store. */
export async function reloadEntities(): Promise<void> {
  const db = await openWebPulseDb();
  const [tasks, notes] = await Promise.all([db.getAll('tasks'), db.getAll('notes')]);
  useApp.setState({
    tasks: tasks.filter((t) => !t.deletedAt).sort(byUpdatedDesc) as LocalTask[],
    notes: notes.filter((n) => !n.deletedAt).sort(byUpdatedDesc) as LocalNote[],
  });
}

/** Stores the server's state of an entity locally, as both the current and the synced version. */
export async function adoptServerEntity(type: EntityType, entity: Entity): Promise<void> {
  const db = await openWebPulseDb();
  const local = { ...entity, syncedVersion: entity.version } as LocalEntity;
  await db.put(STORE_FOR[type], local as never);
}
