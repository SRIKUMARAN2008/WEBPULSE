import 'fake-indexeddb/auto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/src/app';
import { loadConfig } from '../../server/src/config';
import { createPgliteDb, type Db as ServerDb } from '../../server/src/db/client';
import { migrate } from '../../server/src/db/migrate';
import { getToken } from '../src/lib/context';
import { openWebPulseDb } from '../src/lib/db';
import { searchLocal } from '../src/lib/search';
import { initSync, syncTick } from '../src/lib/sync';
import { createEntity, deleteEntity, updateEntity } from '../src/lib/workspace';
import { useApp } from '../src/stores/app';

/**
 * The web app's real sync client (IndexedDB via fake-indexeddb) against the real server
 * (in-memory PGlite), with fetch pointed at a local port.
 */
let server: Server;
let serverDb: ServerDb;
let base = '';
const realFetch = globalThis.fetch;
let networkDown = false;

beforeAll(async () => {
  serverDb = await createPgliteDb('memory');
  await migrate(serverDb);
  const app = createApp({
    config: loadConfig({ NODE_ENV: 'test', PGLITE_DIR: 'memory', LOG_REQUESTS: 'false' }),
    db: serverDb,
  });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    if (networkDown) return Promise.reject(new TypeError('Failed to fetch'));
    return realFetch(`${base}${input}`, init);
  });
  await initSync();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise((r) => server.close(r));
  await serverDb.close();
});

const serverTasks = async () => {
  const res = await realFetch(`${base}/api/tasks`, {
    headers: { Authorization: `Bearer ${getToken()}` },
  });
  return (await res.json()) as { id: string; title: string; version: number; done: boolean }[];
};

describe('local-first writes', () => {
  it('writes the entity and its op together, before any network call', async () => {
    networkDown = true;
    const id = await createEntity('task', { title: 'offline task' });
    await updateEntity('task', id, { done: true });
    const db = await openWebPulseDb();
    expect(await db.get('tasks', id)).toMatchObject({
      title: 'offline task',
      done: true,
      version: 2,
      syncedVersion: 0,
    });
    const ops = await db.getAllFromIndex('ops', 'seq');
    expect(ops.map((o) => [o.type, o.baseVersion, o.status])).toEqual([
      ['create', 0, 'pending'],
      ['update', 1, 'pending'],
    ]);
    expect(useApp.getState().sync.unsettled).toBe(2);
  });

  it('keeps everything queued while the network is down', async () => {
    await syncTick(true);
    expect(useApp.getState().sync.workspaceReady).toBe(false);
    expect(useApp.getState().sync.unsettled).toBe(2);
  });
});

describe('sync on reconnect', () => {
  it('creates the workspace, pushes the queue and records the server versions', async () => {
    networkDown = false;
    for (let i = 0; i < 3 && useApp.getState().sync.unsettled > 0; i++) {
      await syncTick(true);
      if (!useApp.getState().sync.workspaceReady) {
        // ensureWorkspace is throttled to once per 5 s; skip the wait in tests.
        vi.setSystemTime(Date.now() + 6000);
      }
    }
    vi.useRealTimers();
    expect(useApp.getState().sync.workspaceReady).toBe(true);
    expect(useApp.getState().sync.unsettled).toBe(0);
    const tasks = await serverTasks();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ title: 'offline task', done: true, version: 2 });
    const local = await (await openWebPulseDb()).get('tasks', tasks[0]!.id);
    expect(local).toMatchObject({ version: 2, syncedVersion: 2 });
  });

  it('retries a failed push without duplicating it', async () => {
    const id = await createEntity('note', { title: 'n1', body: 'hello' });
    networkDown = true;
    await syncTick(true);
    const db = await openWebPulseDb();
    const [op] = (await db.getAllFromIndex('ops', 'seq')).filter((o) => o.entityId === id);
    expect(op).toMatchObject({ status: 'pending', retryCount: 1 });
    networkDown = false;
    await syncTick(true);
    const { rows } = await serverDb.query('SELECT version FROM notes WHERE id = $1', [id]);
    expect(rows).toEqual([{ version: 1 }]);
  });

  it('pulls changes made on another device', async () => {
    await realFetch(`${base}/api/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'from another device' }),
    });
    await syncTick(true);
    expect(useApp.getState().tasks.map((t) => t.title)).toContain('from another device');
  });

  it('syncs deletes', async () => {
    const id = useApp.getState().tasks.find((t) => t.title === 'from another device')!.id;
    await deleteEntity('task', id);
    expect(useApp.getState().tasks.find((t) => t.id === id)).toBeUndefined();
    await syncTick(true);
    expect((await serverTasks()).find((t) => t.id === id)).toBeUndefined();
  });
});

describe('local computation', () => {
  it('searches and computes stats over IndexedDB', async () => {
    const r = await searchLocal('offline');
    expect(r.computed).toBe('local');
    expect(r.results.map((x) => x.entity.title)).toEqual(['offline task']);
    expect(r.stats).toMatchObject({ tasks: 1, done: 1, notes: 1 });
  });
});
