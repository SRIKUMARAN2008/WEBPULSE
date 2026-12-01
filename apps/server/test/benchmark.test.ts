import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import {
  createFetchRequester,
  expectedState,
  generateWorkload,
  runBenchmark,
  summariseRuns,
  summaryMarkdown,
  type Scenario,
} from '@webpulse/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.js';

const healthy = { latencyMs: 10, jitterMs: 5, failureRate: 0, timeoutRate: 0, offline: false };
const SHORT: Scenario = {
  name: 'short-outage',
  description: 'test scenario',
  phases: [
    { name: 'healthy', durationMs: 3000, from: healthy },
    { name: 'outage', durationMs: 3000, from: { ...healthy, offline: true } },
    { name: 'recovery', durationMs: 3000, from: healthy },
  ],
};

let server: Server;
let close: () => Promise<void>;
let baseUrl = '';

beforeAll(async () => {
  const ctx = await makeApp({ SIMULATION_ENABLED: 'true', RATE_LIMIT_PER_MIN: '100000' });
  server = ctx.app.listen(0);
  await new Promise((r) => server.once('listening', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await ctx.db.close();
  };
});
afterAll(async () => {
  await close();
});

describe('workload', () => {
  it('is deterministic and the expected state follows the intents', () => {
    const a = generateWorkload(7, 10_000, 500);
    expect(a).toEqual(generateWorkload(7, 10_000, 500));
    expect(a).toHaveLength(20);
    expect(a[0]!.type).toBe('create');
    const expected = expectedState(a);
    const writes = [...expected.values()].reduce((s, e) => s + e.writes, 0);
    expect(writes).toBe(a.length);
  });
});

describe('runBenchmark', () => {
  it('loses writes in the baseline during an outage, and none in WebPulse', async () => {
    const result = await runBenchmark({
      request: createFetchRequester(baseUrl),
      scenario: SHORT,
      seed: 11,
      writeIntervalMs: 200,
      drainTimeoutMs: 20_000,
      timeoutMs: 2000,
    });
    expect(result.baseline.intendedWrites).toBe(45);
    expect(result.baseline.lost).toBeGreaterThan(5);
    expect(result.baseline.blockedMs).toBeGreaterThan(0);

    expect(result.webpulse.lost).toBe(0);
    expect(result.webpulse.duplicates).toBe(0);
    expect(result.webpulse.integrity).toMatchObject({ missing: 0, wrongFields: 0, extra: 0 });
    expect(result.webpulse.blockedMs).toBe(0);
    expect(result.webpulse.drainMs).not.toBeNull();
    expect(result.samples).toBeGreaterThan(10);

    // The queue-only control keeps every write too: losslessness comes from the queue.
    expect(result.queueOnly?.client).toBe('queue-only');
    expect(result.queueOnly?.lost).toBe(0);
    expect(result.queueOnly?.duplicates).toBe(0);
    expect(result.queueOnly?.blockedMs).toBe(0);
    expect(result.queueOnly?.meanAckDelayMs).not.toBeNull();
    expect(result.baseline.failedRequests).toBeGreaterThan(0);

    const summary = summariseRuns([result]);
    expect(summary.webpulse.lost).toBe(0);
    expect(summary.queueOnly?.lost).toBe(0);
    const md = summaryMarkdown(summary, [result]);
    expect(md).toContain('| Lost |');
  }, 60_000);
});
