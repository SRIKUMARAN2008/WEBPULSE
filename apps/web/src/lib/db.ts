import type { EntityType, NoteFields, QueuedOp, QueueStore, TaskFields } from '@webpulse/core';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

/** Local copy of an entity. IndexedDB is the source of truth for the UI. */
interface LocalMeta {
  id: string;
  /** Version the next write will be based on (server version after all queued ops apply). */
  version: number;
  /** Last version the server acknowledged; 0 if never synced. */
  syncedVersion: number;
  updatedAt: string;
  deletedAt: string | null;
}
export type LocalTask = LocalMeta & TaskFields;
export type LocalNote = LocalMeta & NoteFields;
export type LocalEntity = LocalTask | LocalNote;

export interface MetaValues {
  token: string;
  workspaceId: string;
  pullCursor: number;
  mediaIndex: MediaIndexItem[];
}

export interface MediaIndexItem {
  id: string;
  title: string;
  bytes: { high: number; med: number; low: number };
}

interface WebPulseDB extends DBSchema {
  tasks: { key: string; value: LocalTask };
  notes: { key: string; value: LocalNote };
  ops: { key: string; value: QueuedOp; indexes: { seq: number } };
  meta: { key: string; value: unknown };
}

export type Db = IDBPDatabase<WebPulseDB>;
export const STORE_FOR: Record<EntityType, 'tasks' | 'notes'> = { task: 'tasks', note: 'notes' };

let dbPromise: Promise<Db> | null = null;

export function openWebPulseDb(name = 'webpulse'): Promise<Db> {
  if (!dbPromise) {
    dbPromise = openDB<WebPulseDB>(name, 1, {
      upgrade(db) {
        db.createObjectStore('tasks', { keyPath: 'id' });
        db.createObjectStore('notes', { keyPath: 'id' });
        const ops = db.createObjectStore('ops', { keyPath: 'opId' });
        ops.createIndex('seq', 'seq');
        db.createObjectStore('meta');
      },
    });
  }
  return dbPromise;
}

/** Test hook: forget the cached connection. */
export function resetDbConnection(): void {
  dbPromise = null;
}

export async function getMeta<K extends keyof MetaValues>(
  db: Db,
  key: K,
): Promise<MetaValues[K] | undefined> {
  return (await db.get('meta', key)) as MetaValues[K] | undefined;
}

export async function setMeta<K extends keyof MetaValues>(
  db: Db,
  key: K,
  value: MetaValues[K],
): Promise<void> {
  await db.put('meta', value, key);
}

export async function deleteMeta(db: Db, key: keyof MetaValues): Promise<void> {
  await db.delete('meta', key);
}

/** The sync engine's persistent queue, backed by the `ops` object store. */
export class IdbQueueStore implements QueueStore {
  constructor(private readonly db: Db) {}

  async all(): Promise<QueuedOp[]> {
    return this.db.getAllFromIndex('ops', 'seq');
  }

  async putMany(ops: QueuedOp[]): Promise<void> {
    if (ops.length === 0) return;
    const tx = this.db.transaction('ops', 'readwrite');
    await Promise.all([...ops.map((op) => tx.store.put(op)), tx.done]);
  }

  async delete(opIds: string[]): Promise<void> {
    if (opIds.length === 0) return;
    const tx = this.db.transaction('ops', 'readwrite');
    await Promise.all([...opIds.map((id) => tx.store.delete(id)), tx.done]);
  }
}
