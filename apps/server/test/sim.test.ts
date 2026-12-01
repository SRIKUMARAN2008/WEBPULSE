import { isSimulatedDrop } from '@webpulse/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { SimSessionStore } from '../src/sim/sessions.js';
import { makeApp } from './helpers.js';

describe('simulation disabled', () => {
  it('lists config but refuses to create sessions', async () => {
    const { app, db } = await makeApp({ SIMULATION_ENABLED: 'false' });
    const info = await request(app).get('/api/sim').expect(200);
    expect(info.body.enabled).toBe(false);
    await request(app).post('/api/sim/sessions').send({}).expect(403);
    await db.close();
  });
});

describe('simulation on a serverless host (SIM_DROP_MODE=signal)', () => {
  it('signals dropped connections instead of destroying the socket', async () => {
    const { app, db } = await makeApp({
      SIMULATION_ENABLED: 'true',
      SIM_HANG_MS: '200',
      SIM_DROP_MODE: 'signal',
    });
    try {
      const id = (await request(app).post('/api/sim/sessions').send({ seed: 1 }).expect(201)).body
        .id as string;
      await request(app)
        .put(`/api/sim/sessions/${id}/profile`)
        .send({ preset: 'disconnect' })
        .expect(200);
      const res = await request(app).get('/api/probe').set('X-WebPulse-Sim', id).expect(502);
      expect(res.headers['x-webpulse-simulated-fault']).toBe('disconnect');
      // Readable by cross-origin clients too.
      const cross = await request(app)
        .get('/api/probe')
        .set('Origin', 'http://localhost:5173')
        .set('X-WebPulse-Sim', id)
        .expect(502);
      expect(cross.headers['access-control-expose-headers']).toContain(
        'X-WebPulse-Simulated-Fault',
      );
      expect(isSimulatedDrop(new Headers(res.headers as Record<string, string>))).toBe(true);

      // A simulated timeout hangs, then signals the drop too.
      await request(app)
        .put(`/api/sim/sessions/${id}/profile`)
        .send({
          profile: { latencyMs: 0, jitterMs: 0, failureRate: 0, timeoutRate: 1, offline: false },
        })
        .expect(200);
      const start = performance.now();
      const hung = await request(app).get('/api/probe').set('X-WebPulse-Sim', id).expect(502);
      expect(performance.now() - start).toBeGreaterThanOrEqual(180);
      expect(hung.headers['x-webpulse-simulated-fault']).toBe('disconnect');
    } finally {
      await db.close();
    }
  });
});

describe('simulation enabled', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  beforeAll(async () => {
    ctx = await makeApp({ SIMULATION_ENABLED: 'true', SIM_HANG_MS: '300' });
  });
  afterAll(async () => {
    await ctx.db.close();
  });

  const session = async (seed = 42) =>
    (await request(ctx.app).post('/api/sim/sessions').send({ seed }).expect(201)).body.id as string;
  const setProfile = (id: string, body: object) =>
    request(ctx.app).put(`/api/sim/sessions/${id}/profile`).send(body).expect(200);
  const probe = (id: string) => request(ctx.app).get('/api/probe').set('X-WebPulse-Sim', id);

  it('lists presets and scenarios', async () => {
    const res = await request(ctx.app).get('/api/sim').expect(200);
    expect(res.body.enabled).toBe(true);
    expect(Object.keys(res.body.presets)).toContain('high-latency');
    expect(res.body.scenarios.map((s: { name: string }) => s.name)).toContain('degrading-network');
  });

  it('leaves requests without the header untouched', async () => {
    const res = await request(ctx.app).get('/api/probe').expect(200);
    expect(res.headers['x-webpulse-simulated']).toBeUndefined();
  });

  it('adds real latency', async () => {
    const id = await session();
    await setProfile(id, {
      profile: { latencyMs: 250, jitterMs: 0, failureRate: 0, timeoutRate: 0, offline: false },
    });
    const start = performance.now();
    const res = await probe(id).expect(200);
    expect(performance.now() - start).toBeGreaterThanOrEqual(240);
    expect(res.headers['x-webpulse-simulated']).toBe('1');
  });

  it('injects HTTP 503 failures', async () => {
    const id = await session();
    await setProfile(id, {
      profile: { latencyMs: 0, jitterMs: 0, failureRate: 1, timeoutRate: 0, offline: false },
    });
    const res = await probe(id).expect(503);
    expect(res.body.error).toBe('simulated failure');
  });

  it('disconnects sockets when offline, while control routes keep working', async () => {
    const id = await session();
    await setProfile(id, { preset: 'disconnect' });
    await expect(probe(id)).rejects.toThrow(/socket hang up|ECONNRESET/);
    // /api/sim is exempt, so the lab can always reset.
    const reset = await request(ctx.app)
      .post(`/api/sim/sessions/${id}/reset`)
      .set('X-WebPulse-Sim', id)
      .expect(200);
    expect(reset.body.presetName).toBe('normal');
    await probe(id).expect(200);
    const state = await request(ctx.app).get(`/api/sim/sessions/${id}`).expect(200);
    expect(state.body.stats.requests).toBe(1);
  });

  it('hangs past the client timeout, then drops the connection', async () => {
    const id = await session();
    await setProfile(id, {
      profile: { latencyMs: 0, jitterMs: 0, failureRate: 0, timeoutRate: 1, offline: false },
    });
    const start = performance.now();
    await expect(probe(id)).rejects.toThrow();
    expect(performance.now() - start).toBeGreaterThanOrEqual(280);
    const state = await request(ctx.app).get(`/api/sim/sessions/${id}`);
    expect(state.body.stats.timeouts).toBe(1);
  });

  it('is repeatable for the same seed', async () => {
    const outcomes = async (seed: number) => {
      const id = await session(seed);
      await setProfile(id, { preset: 'random-failures' });
      const out: number[] = [];
      for (let i = 0; i < 20; i++) out.push((await probe(id)).status);
      return out;
    };
    const a = await outcomes(7);
    expect(a).toEqual(await outcomes(7));
    expect(a).toContain(503);
    expect(a).toContain(200);
  });

  it('runs a scripted scenario and reports its position', async () => {
    const id = await session();
    const res = await request(ctx.app)
      .post(`/api/sim/sessions/${id}/scenario`)
      .send({ name: 'recovery', seed: 3 })
      .expect(200);
    expect(res.body.scenario).toMatchObject({ name: 'recovery', phaseName: 'outage', done: false });
    expect(res.body.profile.offline).toBe(true);
    await expect(probe(id)).rejects.toThrow();
  });

  it('accepts a custom scenario and validates input', async () => {
    const id = await session();
    await request(ctx.app)
      .post(`/api/sim/sessions/${id}/scenario`)
      .send({
        scenario: {
          name: 'custom',
          phases: [
            {
              name: 'slow',
              durationMs: 1000,
              from: { latencyMs: 10, jitterMs: 0, failureRate: 0, timeoutRate: 0, offline: false },
            },
          ],
        },
      })
      .expect(200);
    await request(ctx.app).post(`/api/sim/sessions/${id}/scenario`).send({}).expect(400);
    await setProfile(id, { preset: 'normal' });
    await request(ctx.app)
      .put(`/api/sim/sessions/${id}/profile`)
      .send({ profile: { latencyMs: -1 } })
      .expect(400);
    await request(ctx.app)
      .get('/api/sim/sessions/00000000-0000-4000-8000-000000000000')
      .expect(404);
  });

  it('deletes sessions', async () => {
    const id = await session();
    await request(ctx.app).delete(`/api/sim/sessions/${id}`).expect(204);
    await request(ctx.app).get(`/api/sim/sessions/${id}`).expect(404);
    // An unknown session header no longer injects anything.
    await probe(id).expect(200);
  });
});

// Serverless hosts run several instances, each with its own memory, and route each request to
// any of them. Sessions must work no matter which instance a request lands on.
describe('simulation across server instances', () => {
  let ctx: Awaited<ReturnType<typeof makeApp>>;
  let other: ReturnType<typeof createApp>;
  beforeAll(async () => {
    ctx = await makeApp({ SIMULATION_ENABLED: 'true', SIM_HANG_MS: '300' });
    other = createApp({
      config: ctx.config,
      db: ctx.db,
      sims: new SimSessionStore(ctx.db, { refreshMs: 0, flushMs: 0 }),
    });
  });
  afterAll(async () => {
    await ctx.db.close();
  });

  it('shares sessions, faults, stats and deletes between instances', async () => {
    const id = (await request(ctx.app).post('/api/sim/sessions').send({ seed: 1 }).expect(201)).body
      .id as string;

    // Created on one instance, known on the other.
    await request(other).get(`/api/sim/sessions/${id}`).expect(200);

    // A profile set on one instance is applied by the other.
    await request(ctx.app)
      .put(`/api/sim/sessions/${id}/profile`)
      .send({
        profile: { latencyMs: 0, jitterMs: 0, failureRate: 1, timeoutRate: 0, offline: false },
      })
      .expect(200);
    const res = await request(other).get('/api/probe').set('X-WebPulse-Sim', id).expect(503);
    expect(res.headers['x-webpulse-simulated']).toBe('1');

    // Stats counted on the other instance show up on the first.
    const state = await request(ctx.app).get(`/api/sim/sessions/${id}`).expect(200);
    expect(state.body.stats).toMatchObject({ requests: 1, failures: 1 });

    // A scenario started on the other instance is visible on the first.
    await request(other)
      .post(`/api/sim/sessions/${id}/scenario`)
      .send({ name: 'recovery' })
      .expect(200);
    const running = await request(ctx.app).get(`/api/sim/sessions/${id}`).expect(200);
    expect(running.body.scenario).toMatchObject({ name: 'recovery', phaseName: 'outage' });
    expect(running.body.stats.requests).toBe(0);

    // Deleted on one instance, gone on the other.
    await request(ctx.app).delete(`/api/sim/sessions/${id}`).expect(204);
    await request(other).get(`/api/sim/sessions/${id}`).expect(404);
    await request(other).get('/api/probe').set('X-WebPulse-Sim', id).expect(200);
  });
});
