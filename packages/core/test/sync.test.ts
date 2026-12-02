import { describe, expect, it } from 'vitest';
import { createRng } from '../src/rng.js';
import type { Entity, Operation, OpResult } from '../src/schemas.js';
import { SyncEngine, utf8Length, type SyncTransport } from '../src/sync/engine.js';
import { MemoryQueueStore } from '../src/sync/store.js';

let idCounter = 0;
const uuid = (): string =>
  `00000000-0000-4000-8000-${(++idCounter).toString(16).padStart(12, '0')}`;

/** Minimal in-memory model of the server's push semantics (versions + idempotency). */
class FakeServer implements SyncTransport {
  entities = new Map<string, Entity>();
  processed = new Map<string, OpResult>();
  applyCount = 0;
  /** 'down': throw before processing. 'lose-response': process, then throw. */
  mode: 'up' | 'down' | 'lose-response' = 'up';

  async push(ops: Operation[]): Promise<OpResult[]> {
    if (this.mode === 'down') throw new Error('network down');
    // Like the real server: after a conflict/rejection, later ops on that entity in the same
    // batch are refused too, so they cannot overwrite another device's change.
    const blocked = new Set<string>();
    const results = ops.map((op): OpResult => {
      if (blocked.has(op.entityId) && !this.processed.has(op.opId)) {
        const r: OpResult = {
          opId: op.opId,
          replayed: false,
          entityType: op.entityType,
          entityId: op.entityId,
          status: 'conflict',
          entity: this.entities.get(op.entityId) ?? null,
          error: 'blocked by an earlier conflict',
        };
        this.processed.set(op.opId, r);
        return r;
      }
      const r = this.apply(op);
      if (r.status !== 'applied') blocked.add(op.entityId);
      return r;
    });
    if (this.mode === 'lose-response') throw new Error('response lost');
    return results;
  }

  apply(op: Operation): OpResult {
    const seen = this.processed.get(op.opId);
    if (seen) return { ...seen, replayed: true };
    const current = this.entities.get(op.entityId) ?? null;
    const base = {
      opId: op.opId,
      replayed: false,
      entityType: op.entityType,
      entityId: op.entityId,
    };
    let result: OpResult;
    if (op.type === 'create') {
      if (current) {
        result = { ...base, status: 'conflict', entity: current, error: 'exists' };
      } else {
        const e = {
          id: op.entityId,
          version: 1,
          updatedAt: 'x',
          deletedAt: null,
          title: 't',
          done: false,
          priority: 'normal',
          ...op.payload,
        } as Entity;
        this.entities.set(op.entityId, e);
        this.applyCount++;
        result = { ...base, status: 'applied', entity: e };
      }
    } else if (!current) {
      result = { ...base, status: 'rejected', entity: null, error: 'not found' };
    } else if (current.version !== op.baseVersion) {
      result = { ...base, status: 'conflict', entity: current, error: 'version conflict' };
    } else {
      const e = {
        ...current,
        ...op.payload,
        version: current.version + 1,
        deletedAt: op.type === 'delete' ? 'now' : null,
      } as Entity;
      this.entities.set(op.entityId, e);
      this.applyCount++;
      result = { ...base, status: 'applied', entity: e };
    }
    this.processed.set(op.opId, result);
    return result;
  }
}

function setup(options: { maxBatchBytes?: number } = {}) {
  const server = new FakeServer();
  const store = new MemoryQueueStore();
  let now = 1_000;
  const engine = new SyncEngine({
    store,
    transport: server,
    now: () => now,
    rng: createRng(1),
    newId: uuid,
    maxBatchBytes: options.maxBatchBytes,
  });
  const advance = (ms: number) => {
    now += ms;
  };
  const op = (
    type: Operation['type'],
    entityId: string,
    baseVersion: number,
    payload: Record<string, unknown> = {},
  ): Operation => ({
    opId: uuid(),
    entityType: 'task',
    entityId,
    type,
    payload,
    baseVersion,
    createdAt: now,
  });
  return { server, store, engine, advance, op };
}

const RUN = { batchSize: 10, compress: false };

describe('SyncEngine', () => {
  it('delivers queued ops in order and acks them', async () => {
    const { server, engine, op } = setup();
    const id = uuid();
    await engine.enqueue(op('create', id, 0, { title: 'a' }));
    await engine.enqueue(op('update', id, 1, { title: 'b' }));
    await engine.enqueue(op('update', id, 2, { done: true }));
    const r = await engine.runOnce(RUN);
    expect(r.applied).toBe(3);
    expect(server.entities.get(id)).toMatchObject({ title: 'b', done: true, version: 3 });
    expect(await engine.unsettledCount()).toBe(0);
  });

  it('keeps ops and backs off when the network is down, then delivers on reconnect', async () => {
    const { server, engine, advance, op } = setup();
    await engine.enqueue(op('create', uuid(), 0));
    server.mode = 'down';
    const r1 = await engine.runOnce(RUN);
    expect(r1.networkError).toBe('network down');
    expect((await engine.list())[0]).toMatchObject({ status: 'pending', retryCount: 1 });
    expect((await engine.runOnce(RUN)).skipped).toBe('backoff');

    server.mode = 'up';
    advance(60_000);
    expect((await engine.runOnce(RUN)).applied).toBe(1);
    expect(engine.failureStreak).toBe(0);
  });

  it('never applies an op twice when the response is lost (idempotent replay)', async () => {
    const { server, engine, advance, op } = setup();
    const id = uuid();
    await engine.enqueue(op('create', id, 0));
    await engine.enqueue(op('update', id, 1, { title: 'x' }));
    server.mode = 'lose-response';
    await engine.runOnce(RUN);
    expect(server.applyCount).toBe(2);

    server.mode = 'up';
    advance(60_000);
    const r = await engine.runOnce(RUN);
    expect(r.applied).toBe(2);
    expect(r.replayed).toBe(2);
    expect(server.applyCount).toBe(2);
    expect(server.entities.get(id)?.version).toBe(2);
  });

  it('recovers ops interrupted mid-flight on startup', async () => {
    const { store, server, op } = setup();
    const first = new SyncEngine({ store, transport: server, newId: uuid });
    const queued = await first.enqueue(op('create', uuid(), 0));
    await store.putMany([{ ...queued, status: 'inflight', sent: true }]);

    const second = new SyncEngine({ store, transport: server, newId: uuid });
    expect(await second.init()).toBe(1);
    expect((await second.runOnce(RUN)).applied).toBe(1);
    // The next op continues the sequence rather than reusing seq 1.
    const next = await second.enqueue(op('create', uuid(), 0));
    expect(next.seq).toBe(2);
  });

  it('respects batch size', async () => {
    const { engine, op } = setup();
    for (let i = 0; i < 7; i++) await engine.enqueue(op('create', uuid(), 0));
    expect((await engine.runOnce({ batchSize: 3, compress: false })).sent).toBe(3);
    const reports = await engine.drain({ batchSize: 3, compress: false });
    expect(reports.map((r) => r.sent)).toEqual([3, 1, 0]);
  });

  it('splits a backlog of large ops into batches under the byte budget', async () => {
    const { server, engine, op } = setup({ maxBatchBytes: 50_000 });
    // A long offline session of big note edits: 12 x ~20 KB would be ~240 KB in one push.
    for (let i = 0; i < 12; i++) {
      await engine.enqueue(op('create', uuid(), 0, { title: `n${i}`, body: 'x'.repeat(20_000) }));
    }
    const reports = await engine.drain(RUN);
    expect(reports.map((r) => r.sent)).toEqual([2, 2, 2, 2, 2, 2, 0]);
    expect(server.applyCount).toBe(12);
  });

  it('still sends a single op that is larger than the byte budget', async () => {
    const { engine, op } = setup({ maxBatchBytes: 1_000 });
    await engine.enqueue(op('create', uuid(), 0, { body: 'y'.repeat(5_000) }));
    await engine.enqueue(op('create', uuid(), 0));
    expect((await engine.runOnce(RUN)).sent).toBe(1);
    expect((await engine.runOnce(RUN)).sent).toBe(1);
  });

  it('counts UTF-8 bytes, not UTF-16 code units', () => {
    expect(utf8Length('abc')).toBe(3);
    expect(utf8Length('é')).toBe(2);
    expect(utf8Length('€')).toBe(3);
    expect(utf8Length('😀')).toBe(4);
  });

  it('holds later ops for an entity across batches after a conflict', async () => {
    const { server, engine, op } = setup();
    const id = uuid();
    server.apply(op('create', id, 0));
    server.apply(op('update', id, 1, { title: 'other device' }));
    await engine.enqueue(op('update', id, 1, { title: 'mine' }));
    await engine.runOnce({ batchSize: 1, compress: false });
    await engine.enqueue(op('update', id, 2, { done: true }));
    expect((await engine.runOnce(RUN)).skipped).toBe('empty');
    expect(server.entities.get(id)?.version).toBe(2);
  });

  it('refuses later ops in the same batch after a conflict, then keep-mine rebases them', async () => {
    const { server, engine, op } = setup();
    const id = uuid();
    server.apply(op('create', id, 0, { title: 'server' }));
    server.apply(op('update', id, 1, { title: 'other device' })); // server now v2

    await engine.enqueue(op('update', id, 1, { title: 'mine' }));
    await engine.enqueue(op('update', id, 2, { done: true }));
    const other = uuid();
    await engine.enqueue(op('create', other, 0));

    const r = await engine.runOnce(RUN);
    expect(r.conflicts).toBe(2); // the second op is blocked, not applied over 'other device'
    expect(r.applied).toBe(1); // the unrelated entity still syncs
    expect(server.entities.get(id)?.title).toBe('other device');
    const statuses = (await engine.list()).map((o) => o.status);
    expect(statuses).toEqual(['conflict', 'conflict', 'acked']);
    expect((await engine.runOnce(RUN)).skipped).toBe('empty'); // held, not sent

    const outcome = await engine.resolve('task', id, { kind: 'keep-mine' });
    expect(outcome.discarded).toBe(2);
    expect(outcome.op).toMatchObject({ type: 'update', baseVersion: 2 });
    expect(outcome.op?.payload).toEqual({ title: 'mine', done: true });
    expect((await engine.runOnce(RUN)).applied).toBe(1);
    expect(server.entities.get(id)).toMatchObject({ title: 'mine', done: true, version: 3 });
  });

  it('keep-server discards local ops and returns the server state', async () => {
    const { server, engine, op } = setup();
    const id = uuid();
    server.apply(op('create', id, 0, { title: 'server' }));
    server.apply(op('update', id, 1, { title: 'v2' }));
    await engine.enqueue(op('update', id, 1, { title: 'mine' }));
    await engine.runOnce(RUN);
    const outcome = await engine.resolve('task', id, { kind: 'keep-server' });
    expect(outcome.op).toBeNull();
    expect(outcome.serverEntity).toMatchObject({ title: 'v2', version: 2 });
    expect(await engine.unsettledCount()).toBe(0);
  });

  it('merge sends the merged payload', async () => {
    const { server, engine, op } = setup();
    const id = uuid();
    server.apply(op('create', id, 0));
    server.apply(op('update', id, 1, { title: 'theirs' }));
    await engine.enqueue(op('update', id, 1, { title: 'mine' }));
    await engine.runOnce(RUN);
    await engine.resolve('task', id, { kind: 'merge', payload: { title: 'mine + theirs' } });
    await engine.runOnce(RUN);
    expect(server.entities.get(id)?.title).toBe('mine + theirs');
  });

  it('marks rejected ops failed and lets them be retried', async () => {
    const { engine, op } = setup();
    const queued = await engine.enqueue(op('update', uuid(), 1, { title: 'ghost' }));
    expect((await engine.runOnce(RUN)).rejected).toBe(1);
    expect((await engine.list())[0]).toMatchObject({ status: 'failed', lastError: 'not found' });
    await engine.retry(queued.opId);
    expect((await engine.list())[0]!.status).toBe('pending');
  });

  it('treats ops missing from the response as still pending', async () => {
    const store = new MemoryQueueStore();
    const engine = new SyncEngine({
      store,
      transport: { push: async () => [] },
      newId: uuid,
    });
    await engine.enqueue({
      opId: uuid(),
      entityType: 'note',
      entityId: uuid(),
      type: 'create',
      payload: {},
      baseVersion: 0,
      createdAt: 0,
    });
    const r = await engine.runOnce(RUN);
    expect(r.unanswered).toBe(1);
    expect((await engine.list())[0]!.status).toBe('pending');
  });

  it('prunes old acked ops but never unsettled ones', async () => {
    const server = new FakeServer();
    const store = new MemoryQueueStore();
    const engine = new SyncEngine({ store, transport: server, newId: uuid, keepFinished: 2 });
    for (let i = 0; i < 5; i++) {
      await engine.enqueue({
        opId: uuid(),
        entityType: 'task',
        entityId: uuid(),
        type: 'create',
        payload: {},
        baseVersion: 0,
        createdAt: i,
      });
    }
    await engine.runOnce(RUN);
    expect((await engine.list()).length).toBe(2);
  });
});
