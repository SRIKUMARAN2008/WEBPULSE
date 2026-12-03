import { describe, expect, it } from 'vitest';
import { categorise, HeuristicPredictor } from '../src/prediction/heuristic.js';
import type { PredictionOk } from '../src/types.js';
import { fail, ok, series } from './helpers.js';

const predictor = new HeuristicPredictor();

function predictOk(...args: Parameters<HeuristicPredictor['predict']>): PredictionOk {
  const p = predictor.predict(...args);
  if (p.status !== 'OK') throw new Error(`expected OK, got ${p.status}`);
  return p;
}

describe('HeuristicPredictor', () => {
  it('returns INSUFFICIENT_EVIDENCE with too few samples', () => {
    const p = predictor.predict([ok(0, 100), ok(1000, 100)], 1000);
    expect(p.status).toBe('INSUFFICIENT_EVIDENCE');
    if (p.status === 'INSUFFICIENT_EVIDENCE') {
      expect(p.sampleCount).toBe(2);
      expect(p.minSamples).toBe(5);
    }
  });

  it('gives low risk and high confidence on a stable network', () => {
    const p = predictOk(
      series(0, 30_000, 1000, (t, i) => ok(t, 90 + (i % 3) * 5)),
      30_000,
    );
    expect(p.risk).toBeLessThan(0.1);
    expect(p.category).toBe('low');
    expect(p.confidence).toBeGreaterThan(0.8);
    expect(p.timeToThresholdS).toBeNull();
  });

  it('raises risk on rising latency before the threshold is crossed', () => {
    // 150 ms -> ~530 ms over 20 s (+20 ms/s): under the 800 ms threshold, crossing in ~15 s.
    const samples = series(0, 20_000, 1000, (t) => ok(t, 150 + (t / 1000) * 20));
    const p = predictOk(samples, 20_000);
    expect(Math.max(...samples.map((s) => s.latencyMs!))).toBeLessThan(800);
    expect(p.risk).toBeGreaterThan(0.6);
    expect(p.timeToThresholdS).not.toBeNull();
    expect(p.timeToThresholdS!).toBeGreaterThan(5);
    expect(p.timeToThresholdS!).toBeLessThan(25);
    expect(p.contributors[0]!.feature).toBe('projectedLatency');
  });

  it('keeps risk moderate for a slow rise far from the threshold', () => {
    const samples = series(0, 30_000, 1000, (t) => ok(t, 150 + (t / 1000) * 3));
    expect(predictOk(samples, 30_000).risk).toBeLessThan(0.3);
  });

  it('gives high risk at a high failure rate', () => {
    const samples = series(0, 20_000, 1000, (t, i) => (i % 2 === 0 ? fail(t) : ok(t, 200)));
    const p = predictOk(samples, 20_000);
    expect(p.risk).toBeGreaterThan(0.6);
  });

  it('gives severe risk on a sudden outage', () => {
    const samples = [
      ...series(0, 20_000, 1000, (t) => ok(t, 100)),
      ...series(20_000, 24_000, 1000, (t) => fail(t, true)),
    ];
    const p = predictOk(samples, 24_000);
    expect(p.risk).toBeGreaterThan(0.85);
    expect(p.category).toBe('severe');
  });

  it('returns a contribution for every weighted feature, sorted by magnitude', () => {
    const p = predictOk(
      series(0, 10_000, 1000, (t) => ok(t, 100)),
      10_000,
    );
    expect(p.contributors).toHaveLength(9); // 8 hand-weighted signals + recentTrouble (weight 0)
    for (let i = 1; i < p.contributors.length; i++) {
      expect(Math.abs(p.contributors[i - 1]!.contribution)).toBeGreaterThanOrEqual(
        Math.abs(p.contributors[i]!.contribution),
      );
    }
  });

  it('has lower confidence with more jitter', () => {
    const calm = predictOk(
      series(0, 20_000, 1000, (t) => ok(t, 200)),
      20_000,
    );
    const noisy = predictOk(
      series(0, 20_000, 1000, (t, i) => ok(t, i % 2 === 0 ? 50 : 350)),
      20_000,
    );
    expect(noisy.confidence).toBeLessThan(calm.confidence);
  });

  it('categorises risk', () => {
    expect(categorise(0.1)).toBe('low');
    expect(categorise(0.5)).toBe('elevated');
    expect(categorise(0.7)).toBe('high');
    expect(categorise(0.9)).toBe('severe');
  });
});
