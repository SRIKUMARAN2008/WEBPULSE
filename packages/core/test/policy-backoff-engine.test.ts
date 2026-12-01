import { describe, expect, it } from 'vitest';
import { policyFor } from '../src/adaptation/policy.js';
import { NetworkEngine } from '../src/engine.js';
import { createRng } from '../src/rng.js';
import { backoffDelay } from '../src/sync/backoff.js';
import { NETWORK_MODES, type Prediction } from '../src/types.js';
import { fail, ok } from './helpers.js';

const riskyPrediction: Prediction = {
  status: 'OK',
  t: 0,
  horizonS: 15,
  risk: 0.5,
  category: 'elevated',
  confidence: 0.9,
  contributors: [],
  timeToThresholdS: 12,
  sampleCount: 20,
};

describe('policyFor', () => {
  it('covers every mode with a complete policy', () => {
    for (const mode of NETWORK_MODES) {
      const p = policyFor(mode, null);
      expect(p.mode).toBe(mode);
      expect(['high', 'med', 'low']).toContain(p.mediaQuality);
    }
  });

  it('HEALTHY is full functionality with no adaptations', () => {
    const p = policyFor('HEALTHY', null);
    expect(p).toMatchObject({
      mediaQuality: 'high',
      compressPayloads: false,
      computeLocation: 'server',
      cacheStrategy: 'stale-while-revalidate',
      syncPaused: false,
    });
    expect(p.notes).toEqual([]);
  });

  it('DEGRADED changes every official adaptation area', () => {
    const h = policyFor('HEALTHY', null);
    const d = policyFor('DEGRADED', null);
    expect(d.prefetch).toBe(true); // resource loading
    expect(d.allowBackgroundRequests).toBe(false); // API calls
    expect(d.syncIntervalMs).toBeGreaterThan(h.syncIntervalMs); // sync frequency
    expect(d.mediaQuality).not.toBe(h.mediaQuality); // media quality
    expect(d.compressPayloads).toBe(true); // compression
    expect(d.cacheStrategy).toBe('cache-first'); // caching
    expect(d.computeLocation).toBe('local'); // computation location
    expect(d.notes.length).toBeGreaterThanOrEqual(7);
  });

  it('OFFLINE pauses sync', () => {
    expect(policyFor('OFFLINE', null).syncPaused).toBe(true);
  });

  it('arms prefetch in HEALTHY when the forecast is risky', () => {
    expect(policyFor('HEALTHY', riskyPrediction).prefetch).toBe(true);
    expect(policyFor('HEALTHY', { ...riskyPrediction, risk: 0.1 }).prefetch).toBe(false);
  });
});

describe('backoffDelay', () => {
  it('grows exponentially, stays within [cap/2, cap] and respects the max', () => {
    const rng = createRng(42);
    for (let attempt = 0; attempt < 12; attempt++) {
      const cap = Math.min(30_000, 500 * 2 ** attempt);
      const d = backoffDelay(attempt, rng);
      expect(d).toBeGreaterThanOrEqual(cap / 2);
      expect(d).toBeLessThanOrEqual(cap);
    }
  });

  it('is deterministic with a seeded rng', () => {
    const a = [0, 1, 2, 3].map((n) => backoffDelay(n, createRng(7)));
    const b = [0, 1, 2, 3].map((n) => backoffDelay(n, createRng(7)));
    expect(a).toEqual(b);
  });

  it('rejects a negative attempt', () => {
    expect(() => backoffDelay(-1)).toThrow(RangeError);
  });
});

describe('createRng', () => {
  it('is deterministic and in [0, 1)', () => {
    const a = createRng(123);
    const b = createRng(123);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});

describe('NetworkEngine', () => {
  it('runs a degrade -> outage -> recovery cycle end to end', () => {
    const engine = new NetworkEngine(0);
    const modes: string[] = [];
    let t = 0;
    const tick = (sample: ReturnType<typeof ok>) => {
      engine.record(sample);
      modes.push(engine.evaluate(t).mode);
      t += 1000;
    };
    for (let i = 0; i < 15; i++) tick(ok(t, 100)); // healthy
    for (let i = 0; i < 15; i++) tick(ok(t, 100 + i * 60)); // ramp
    for (let i = 0; i < 6; i++) tick(fail(t, true)); // outage
    for (let i = 0; i < 40; i++) tick(ok(t, 100)); // recovery

    const firstDegraded = modes.findIndex((m) => m === 'DEGRADED' || m === 'CRITICAL');
    expect(modes.slice(0, 15).every((m) => m === 'HEALTHY')).toBe(true);
    // Escalates during the ramp, before the outage begins at index 30.
    expect(firstDegraded).toBeGreaterThan(14);
    expect(firstDegraded).toBeLessThan(30);
    expect(modes).toContain('OFFLINE');
    expect(modes).toContain('RECOVERING');
    expect(modes[modes.length - 1]).toBe('HEALTHY');
  });

  it('keeps history sorted when a late sample arrives', () => {
    const engine = new NetworkEngine(0);
    engine.record(ok(2000, 100));
    engine.record(ok(1000, 100));
    const ts = engine.history.toArray().map((s) => s.t);
    expect(ts).toEqual([2000, 2000]);
  });
});
