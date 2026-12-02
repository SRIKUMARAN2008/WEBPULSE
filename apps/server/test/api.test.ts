import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS, migrate } from '../src/db/migrate.js';
import { makeApp, newWorkspace, op } from './helpers.js';

let ctx: Awaited<ReturnType<typeof makeApp>>;
let ws: Awaited<ReturnType<typeof newWorkspace>>;

beforeAll(async () => {
  ctx = await makeApp();
  ws = await newWorkspace(ctx.app);
});
afterAll(async () => {
  await ctx.db.close();
});

describe('health, probe and migrations', () => {
  it('reports health', async () => {
    const res = await request(ctx.app).get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'pglite', simulationEnabled: false });
  });

  it('serves an uncached probe', async () => {
    const res = await request(ctx.app).get('/api/probe').expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(typeof res.body.t).toBe('number');
  });

  it('migrations are idempotent', async () => {
    expect(await migrate(ctx.db)).toEqual([]);
    const { rows } = await ctx.db.query<{ name: string }>('SELECT name FROM schema_migrations');
    expect(rows.map((r) => r.name)).toEqual(MIGRATIONS.map((m) => m.name));
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await request(ctx.app).get('/api/nope').expect(404);
    expect(res.body.error).toMatch(/no route/);
  });
});

describe('workspace auth', () => {
  it('rejects missing, malformed and unknown tokens', async () => {
    await request(ctx.app).get('/api/tasks').expect(401);
    await request(ctx.app).get('/api/tasks').set('Authorization', 'Basic abc').expect(401);
    await request(ctx.app)
      .get('/api/tasks')
      .set('Authorization', `Bearer ${'x'.repeat(43)}`)
      .expect(401);
  });

  it('stores only a hash of the token', async () => {
    const { rows } = await ctx.db.query<{ token_hash: string }>(
      'SELECT token_hash FROM workspaces WHERE id = $1',
      [ws.workspaceId],
    );
    expect(rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.token_hash).not.toBe(ws.token);
  });

  it('returns the workspace for /me', async () => {
    const res = await request(ctx.app).get('/api/workspaces/me').set('Authorization', ws.auth);
    expect(res.body.workspaceId).toBe(ws.workspaceId);
  });

  it('scopes every entity to its workspace', async () => {
    const other = await newWorkspace(ctx.app);
    const created = await request(ctx.app)
      .post('/api/tasks')
      .set('Authorization', ws.auth)
      .send({ title: 'private' })
      .expect(201);
    const id = created.body.id as string;
    await request(ctx.app).get(`/api/tasks/${id}`).set('Authorization', other.auth).expect(404);
    await request(ctx.app)
      .patch(`/api/tasks/${id}`)
      .set('Authorization', other.auth)
      .send({ title: 'hijack' })
      .expect(404);
    const list = await request(ctx.app).get('/api/tasks').set('Authorization', other.auth);
    expect(list.body).toEqual([]);
    // The same entity id can exist independently in another workspace.
    await request(ctx.app)
      .post('/api/tasks')
      .set('Authorization', other.auth)
      .send({ id, title: 'theirs' })
      .expect(201);
  });
});

describe('tasks and notes CRUD', () => {
  it('creates with defaults, reads, updates with versions and soft-deletes', async () => {
    const c = await request(ctx.app)
      .post('/api/tasks')
      .set('Authorization', ws.auth)
      .send({ title: '  Buy milk ' })
      .expect(201);
    expect(c.body).toMatchObject({
      title: 'Buy milk',
      done: false,
      priority: 'normal',
      version: 1,
    });
    const id = c.body.id as string;

    const u = await request(ctx.app)
      .patch(`/api/tasks/${id}`)
      .set('Authorization', ws.auth)
      .send({ baseVersion: 1, done: true })
      .expect(200);
    expect(u.body).toMatchObject({ done: true, version: 2 });

    const conflict = await request(ctx.app)
      .patch(`/api/tasks/${id}`)
      .set('Authorization', ws.auth)
      .send({ baseVersion: 1, title: 'stale' })
      .expect(409);
    expect(conflict.body.entity.version).toBe(2);

    await request(ctx.app)
      .delete(`/api/tasks/${id}?baseVersion=2`)
      .set('Authorization', ws.auth)
      .expect(200);
    await request(ctx.app).get(`/api/tasks/${id}`).set('Authorization', ws.auth).expect(404);
    const list = await request(ctx.app).get('/api/tasks').set('Authorization', ws.auth);
    expect(list.body.find((t: { id: string }) => t.id === id)).toBeUndefined();
  });

  it('validates bodies', async () => {
    const res = await request(ctx.app)
      .post('/api/tasks')
      .set('Authorization', ws.auth)
      .send({ title: '', priority: 'urgent' })
      .expect(400);
    expect(res.body.error).toMatch(/title/);
    await request(ctx.app).get('/api/tasks/not-a-uuid').set('Authorization', ws.auth).expect(400);
  });

  it('ignores unknown fields instead of storing them', async () => {
    const res = await request(ctx.app)
      .post('/api/notes')
      .set('Authorization', ws.auth)
      .send({ title: 'n', body: 'hello', workspace_id: randomUUID(), version: 99 })
      .expect(201);
    expect(res.body).toMatchObject({ title: 'n', body: 'hello', version: 1 });
    expect(res.body.workspace_id).toBeUndefined();
  });

  it('makes POST retries safe with an Idempotency-Key', async () => {
    const key = randomUUID();
    const send = () =>
      request(ctx.app)
        .post('/api/notes')
        .set('Authorization', ws.auth)
        .set('Idempotency-Key', key)
        .send({ title: 'once' });
    const a = await send().expect(201);
    const b = await send().expect(201);
    expect(b.body.id).toBe(a.body.id);
    expect(b.headers['x-webpulse-replayed']).toBe('true');
    const { rows } = await ctx.db.query(
      "SELECT 1 FROM notes WHERE workspace_id = $1 AND title = 'once'",
      [ws.workspaceId],
    );
    expect(rows).toHaveLength(1);
  });

  it('rejects malformed JSON and oversized bodies safely', async () => {
    const bad = await request(ctx.app)
      .post('/api/tasks')
      .set('Authorization', ws.auth)
      .set('Content-Type', 'application/json')
      .send('{"title":')
      .expect(400);
    expect(bad.body).toEqual({ error: 'malformed JSON body' });
    await request(ctx.app)
      .post('/api/notes')
      .set('Authorization', ws.auth)
      .send({ title: 'big', body: 'x'.repeat(600_000) })
      .expect(413);
  });
});

describe('sync push', () => {
  it('applies ops in order and is idempotent on replay', async () => {
    const id = randomUUID();
    const ops = [
      op({ type: 'create', entityId: id, payload: { title: 'a' } }),
      op({ type: 'update', entityId: id, baseVersion: 1, payload: { title: 'b' } }),
    ];
    const first = await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({ ops })
      .expect(200);
    expect(first.body.results.map((r: { status: string }) => r.status)).toEqual([
      'applied',
      'applied',
    ]);
    const replay = await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({ ops })
      .expect(200);
    expect(replay.body.results.every((r: { replayed: boolean }) => r.replayed)).toBe(true);
    expect(replay.body.results[1].entity).toMatchObject({ title: 'b', version: 2 });

    const { rows } = await ctx.db.query<{ version: number }>(
      'SELECT version FROM tasks WHERE workspace_id = $1 AND id = $2',
      [ws.workspaceId, id],
    );
    expect(rows).toEqual([{ version: 2 }]);
    const log = await ctx.db.query('SELECT 1 FROM change_log WHERE entity_id = $1', [id]);
    expect(log.rows).toHaveLength(2);
  });

  it('stamps a batch in the order it was applied, so lists keep their order after sync', async () => {
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    const res = await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({
        ops: ids.map((id, i) => op({ type: 'create', entityId: id, payload: { title: `t${i}` } })),
      })
      .expect(200);
    const stamps = res.body.results.map((r: { entity: { updatedAt: string } }) =>
      Date.parse(r.entity.updatedAt),
    );
    // Strictly increasing: one transaction's now() would give every row the same time.
    expect(stamps[1]).toBeGreaterThan(stamps[0]);
    expect(stamps[2]).toBeGreaterThan(stamps[1]);
  });

  it('reports conflicts with the server state and blocks later ops on that entity', async () => {
    const id = randomUUID();
    await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({
        ops: [
          op({ type: 'create', entityId: id, payload: { title: 'v1' } }),
          op({ type: 'update', entityId: id, baseVersion: 1, payload: { title: 'other device' } }),
        ],
      });
    const res = await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({
        ops: [
          op({ type: 'update', entityId: id, baseVersion: 1, payload: { title: 'mine' } }),
          op({ type: 'update', entityId: id, baseVersion: 2, payload: { done: true } }),
          op({ type: 'create', payload: { title: 'unrelated' } }),
        ],
      })
      .expect(200);
    const [a, b, c] = res.body.results;
    expect(a).toMatchObject({ status: 'conflict', entity: { title: 'other device', version: 2 } });
    expect(b.status).toBe('conflict');
    expect(b.error).toMatch(/blocked/);
    expect(c.status).toBe('applied');
    const task = await request(ctx.app).get(`/api/tasks/${id}`).set('Authorization', ws.auth);
    expect(task.body).toMatchObject({ title: 'other device', done: false });
  });

  it('rejects ops on missing entities and invalid payloads', async () => {
    const res = await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({
        ops: [
          op({ type: 'update', baseVersion: 1, payload: { title: 'ghost' } }),
          op({ type: 'create', entityType: 'note', payload: { title: 'x'.repeat(201) } }),
        ],
      })
      .expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual([
      'rejected',
      'rejected',
    ]);
  });

  it('restores a deleted entity when an update is based on the delete version', async () => {
    const id = randomUUID();
    await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({
        ops: [
          op({ type: 'create', entityId: id, payload: { title: 'x' } }),
          op({ type: 'delete', entityId: id, baseVersion: 1 }),
          op({ type: 'update', entityId: id, baseVersion: 2, payload: { title: 'back' } }),
        ],
      })
      .expect(200);
    const res = await request(ctx.app).get(`/api/tasks/${id}`).set('Authorization', ws.auth);
    expect(res.body).toMatchObject({ title: 'back', version: 3, deletedAt: null });
  });

  it('accepts gzip-compressed bodies', async () => {
    const id = randomUUID();
    const body = JSON.stringify({
      ops: [
        op({
          type: 'create',
          entityType: 'note',
          entityId: id,
          payload: { title: 'gz', body: 'z'.repeat(5000) },
        }),
      ],
    });
    const gz = gzipSync(body);
    expect(gz.length).toBeLessThan(body.length / 10);
    const res = await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .serialize((b: unknown) => b as string) // send the raw gzip bytes, not JSON of a Buffer
      .send(gz)
      .expect(200);
    expect(res.body.results[0].status).toBe('applied');
  });

  it('validates the push body', async () => {
    await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({ ops: [] })
      .expect(400);
    await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', ws.auth)
      .send({ ops: [{ ...op({ type: 'create' }), extra: 1 }] })
      .expect(400);
  });
});

describe('sync pull', () => {
  it('returns the latest state per entity after a cursor, with paging', async () => {
    const fresh = await newWorkspace(ctx.app);
    const ids = [randomUUID(), randomUUID()];
    await request(ctx.app)
      .post('/api/sync/push')
      .set('Authorization', fresh.auth)
      .send({
        ops: [
          op({ type: 'create', entityId: ids[0], payload: { title: 'one' } }),
          op({ type: 'update', entityId: ids[0], baseVersion: 1, payload: { title: 'one!' } }),
          op({ type: 'create', entityType: 'note', entityId: ids[1], payload: { title: 'two' } }),
        ],
      });
    const all = await request(ctx.app)
      .get('/api/sync/pull?since=0')
      .set('Authorization', fresh.auth)
      .expect(200);
    expect(all.body.changes).toHaveLength(2);
    expect(all.body.changes[0].entity).toMatchObject({ title: 'one!', version: 2 });
    expect(all.body.hasMore).toBe(false);

    const page = await request(ctx.app)
      .get('/api/sync/pull?since=0&limit=1')
      .set('Authorization', fresh.auth);
    expect(page.body.hasMore).toBe(true);
    const rest = await request(ctx.app)
      .get(`/api/sync/pull?since=${page.body.cursor}`)
      .set('Authorization', fresh.auth);
    expect(rest.body.changes.length).toBe(2);

    const none = await request(ctx.app)
      .get(`/api/sync/pull?since=${all.body.cursor}`)
      .set('Authorization', fresh.auth);
    expect(none.body).toMatchObject({ changes: [], cursor: all.body.cursor, hasMore: false });
  });
});

describe('search', () => {
  it('searches titles and note bodies and reports stats computed on the server', async () => {
    const fresh = await newWorkspace(ctx.app);
    const post = (path: string, body: object) =>
      request(ctx.app).post(path).set('Authorization', fresh.auth).send(body).expect(201);
    await post('/api/tasks', { title: 'Write report', priority: 'high' });
    await post('/api/tasks', { title: '100% done', done: true });
    await post('/api/notes', { title: 'Ideas', body: 'the report should cover latency' });

    const res = await request(ctx.app)
      .get('/api/search?q=report')
      .set('Authorization', fresh.auth)
      .expect(200);
    expect(res.body.computed).toBe('server');
    expect(res.body.results).toHaveLength(2);
    expect(res.body.stats).toEqual({ tasks: 2, done: 1, openHighPriority: 1, notes: 1 });

    // LIKE wildcards are matched literally.
    const pct = await request(ctx.app).get('/api/search?q=%25').set('Authorization', fresh.auth);
    expect(pct.body.results.map((r: { entity: { title: string } }) => r.entity.title)).toEqual([
      '100% done',
    ]);
  });
});

describe('media variants', () => {
  it('serves real PNG variants whose size falls with quality', async () => {
    const list = await request(ctx.app).get('/api/media').expect(200);
    const sizes = list.body[0].bytes;
    expect(sizes.high).toBeGreaterThan(sizes.med * 1.8);
    expect(sizes.med).toBeGreaterThan(sizes.low * 2);

    const img = await request(ctx.app).get('/api/media/aurora?q=low').expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect((img.body as Buffer).subarray(1, 4).toString()).toBe('PNG');
    expect(Number(img.headers['x-webpulse-media-bytes'])).toBe((img.body as Buffer).length);

    await request(ctx.app).get('/api/media/nope').expect(404);
    await request(ctx.app).get('/api/media/aurora?q=ultra').expect(400);
  });
});
