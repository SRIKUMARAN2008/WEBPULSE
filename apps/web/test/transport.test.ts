import { policyFor, type AdaptationPolicy, type NetworkMode } from '@webpulse/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeferredError,
  MAX_QUEUED_REQUESTS,
  Transport,
  type QueuedRequestInfo,
} from '../src/lib/transport';

let policy: AdaptationPolicy | null = null;
let calls: string[] = [];
let queueSnapshots: QueuedRequestInfo[][] = [];
let released: QueuedRequestInfo[][] = [];

const setMode = (mode: NetworkMode) => {
  policy = policyFor(mode, null);
};

function makeTransport(): Transport {
  return new Transport({
    getToken: () => null,
    getSimSession: () => null,
    getPolicy: () => policy,
    onSample: () => undefined,
    onQueueChange: (q) => queueSnapshots.push(q),
    onReleased: (r) => released.push(r),
  });
}

/** Lets queued promise callbacks run. */
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  policy = null;
  calls = [];
  queueSnapshots = [];
  released = [];
  vi.stubGlobal('fetch', async (input: string) => {
    calls.push(input);
    return new Response(JSON.stringify({ path: input }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Transport request priorities', () => {
  it('sends every priority when healthy', async () => {
    setMode('HEALTHY');
    const t = makeTransport();
    await t.json('/api/a', { priority: 'background' });
    await t.json('/api/b', { priority: 'normal' });
    expect(calls).toEqual(['/api/a', '/api/b']);
  });

  it('rejects a deferred background request by default, without touching the network', async () => {
    setMode('DEGRADED');
    const t = makeTransport();
    await expect(t.json('/api/a', { priority: 'background' })).rejects.toBeInstanceOf(
      DeferredError,
    );
    // Normal requests still go out in DEGRADED.
    await t.json('/api/b', { priority: 'normal' });
    expect(calls).toEqual(['/api/b']);
  });
});

describe('Transport deferred queue', () => {
  it('holds a non-critical request and sends it once the policy allows it', async () => {
    setMode('DEGRADED');
    const t = makeTransport();
    const pending = t.json<{ path: string }>('/api/media', {
      priority: 'background',
      whenDeferred: 'queue',
    });
    await flush();
    expect(calls).toEqual([]);
    expect(t.queued.map((q) => q.path)).toEqual(['/api/media']);
    expect(queueSnapshots.at(-1)).toHaveLength(1);

    // Still held while background requests are not allowed.
    setMode('RECOVERING');
    expect(t.release()).toBe(0);

    setMode('HEALTHY');
    expect(t.release()).toBe(1);
    await expect(pending).resolves.toEqual({ path: '/api/media' });
    expect(calls).toEqual(['/api/media']);
    expect(t.queued).toEqual([]);
    expect(released.at(-1)?.map((r) => r.path)).toEqual(['/api/media']);
  });

  it('keeps normal requests queued in CRITICAL and releases them in DEGRADED', async () => {
    setMode('CRITICAL');
    const t = makeTransport();
    const pending = t.json('/api/n', { priority: 'normal', whenDeferred: 'queue' });
    expect(t.release()).toBe(0);
    setMode('DEGRADED');
    expect(t.release()).toBe(1);
    await pending;
    expect(calls).toEqual(['/api/n']);
  });

  it('sends the same queued GET once and gives every caller its own response', async () => {
    setMode('DEGRADED');
    const t = makeTransport();
    const a = t.json('/api/same', { priority: 'background', whenDeferred: 'queue' });
    const b = t.json('/api/same', { priority: 'background', whenDeferred: 'queue' });
    expect(t.queued).toHaveLength(1);
    setMode('HEALTHY');
    t.release();
    await expect(Promise.all([a, b])).resolves.toEqual([
      { path: '/api/same' },
      { path: '/api/same' },
    ]);
    expect(calls).toEqual(['/api/same']);
  });

  it('releases in the order requests were queued', async () => {
    setMode('DEGRADED');
    const t = makeTransport();
    const all = ['/api/1', '/api/2', '/api/3'].map((p) =>
      t.json(p, { priority: 'background', whenDeferred: 'queue' }),
    );
    setMode('STABLE');
    expect(t.release()).toBe(3);
    await Promise.all(all);
    expect(calls).toEqual(['/api/1', '/api/2', '/api/3']);
  });

  it('drops a queued request whose caller aborts it', async () => {
    setMode('DEGRADED');
    const t = makeTransport();
    const controller = new AbortController();
    const pending = t.json('/api/gone', {
      priority: 'background',
      whenDeferred: 'queue',
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(DeferredError);
    expect(t.queued).toEqual([]);
    setMode('HEALTHY');
    expect(t.release()).toBe(0);
    expect(calls).toEqual([]);
  });

  it('refuses new requests once the queue is full', async () => {
    setMode('DEGRADED');
    const t = makeTransport();
    for (let i = 0; i < MAX_QUEUED_REQUESTS; i++) {
      void t.json(`/api/q${i}`, { priority: 'background', whenDeferred: 'queue' });
    }
    await expect(
      t.json('/api/one-too-many', { priority: 'background', whenDeferred: 'queue' }),
    ).rejects.toThrow(/queue is full/);
    expect(t.queued).toHaveLength(MAX_QUEUED_REQUESTS);
  });
});
