import { describe, expect, it } from 'vitest';
import { computeFeatures } from '../src/monitor/features.js';
import { RingBuffer } from '../src/monitor/ring-buffer.js';
import { fail, ok, series } from './helpers.js';

describe('RingBuffer', () => {
  it('keeps items oldest first and never exceeds capacity', () => {
    const rb = new RingBuffer<number>(3);
    expect(rb.toArray()).toEqual([]);
    expect(rb.last()).toBeUndefined();
    [1, 2, 3, 4, 5].forEach((n) => rb.push(n));
    expect(rb.size).toBe(3);
    expect(rb.toArray()).toEqual([3, 4, 5]);
    expect(rb.last()).toBe(5);
  });

  it('clears', () => {
    const rb = new RingBuffer<number>(2);
    rb.push(1);
    rb.clear();
    expect(rb.size).toBe(0);
    rb.push(7);
    expect(rb.toArray()).toEqual([7]);
  });

  it('rejects invalid capacity', () => {
    expect(() => new RingBuffer(0)).toThrow(RangeError);
    expect(() => new RingBuffer(1.5)).toThrow(RangeError);
  });
});

describe('computeFeatures', () => {
  it('handles an empty history', () => {
    const f = computeFeatures([], 1000);
    expect(f.shortCount).toBe(0);
    expect(f.ewmaLatencyMs).toBeNull();
    expect(f.failureRateShort).toBe(0);
    expect(f.consecutiveFailures).toBe(0);
    expect(f.lastSampleAgeMs).toBeNull();
  });

  it('measures a steady network', () => {
    const samples = series(0, 20_000, 1000, (t) => ok(t, 100));
    const f = computeFeatures(samples, 20_000);
    expect(f.ewmaLatencyMs).toBeCloseTo(100);
    expect(f.p50LatencyMs).toBe(100);
    expect(f.jitterMs).toBe(0);
    expect(f.latencySlopeMsPerS).toBeCloseTo(0);
    expect(f.failureRateShort).toBe(0);
  });

  it('detects a rising latency trend', () => {
    // +20 ms per second
    const samples = series(0, 30_000, 1000, (t) => ok(t, 100 + (t / 1000) * 20));
    const f = computeFeatures(samples, 30_000);
    expect(f.latencySlopeMsPerS).toBeCloseTo(20, 5);
  });

  it('counts failures, timeouts and consecutive failures', () => {
    const samples = [
      ...series(0, 5000, 1000, (t) => ok(t, 100)),
      fail(5000),
      ok(6000, 100),
      fail(7000, true),
      fail(8000, true),
      fail(9000),
    ];
    const f = computeFeatures(samples, 9000);
    expect(f.consecutiveFailures).toBe(3);
    expect(f.failureRateShort).toBeCloseTo(4 / 10);
    expect(f.timeoutRateShort).toBeCloseTo(2 / 10);
  });

  it('ignores samples after `now` (no leakage)', () => {
    const samples = [ok(1000, 100), ok(2000, 100), fail(3000), fail(4000)];
    const f = computeFeatures(samples, 2000);
    expect(f.consecutiveFailures).toBe(0);
    expect(f.longCount).toBe(2);
  });

  it('uses the short window for failure rate and the long window for its delta', () => {
    const samples = [
      ...series(0, 50_000, 1000, (t) => ok(t, 100)),
      ...series(50_000, 60_000, 1000, (t) => fail(t)),
    ];
    const f = computeFeatures(samples, 59_500);
    expect(f.failureRateShort).toBe(1);
    expect(f.failureRateDelta).toBeGreaterThan(0.5);
  });
});
