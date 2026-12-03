import { describe, expect, it } from 'vitest';
import { evaluatePredictor } from '../src/evaluation/metrics.js';
import { synthesizeSamples, synthesizeSession } from '../src/evaluation/synthetic.js';
import { AdaptivePredictor, WEIGHT_NAMES } from '../src/prediction/adaptive.js';
import { HeuristicPredictor } from '../src/prediction/heuristic.js';
import { SCENARIOS } from '../src/simulation/scenarios.js';
import type { PredictionOk, Sample } from '../src/types.js';
import { fail, ok, series } from './helpers.js';

/** Feeds `samples` to a predictor one second at a time, as the app's evaluation loop does. */
function replay(p: AdaptivePredictor, samples: readonly Sample[], until: number) {
  let last = p.predict([], 0);
  for (let t = 0, v = 0; t <= until; t += 1000) {
    while (v < samples.length && samples[v]!.t <= t) v++;
    last = p.predict(samples.slice(0, v), t);
  }
  return last;
}

const okPrediction = (p: ReturnType<AdaptivePredictor['predict']>): PredictionOk => {
  if (p.status !== 'OK') throw new Error(`expected OK, got ${p.status}`);
  return p;
};

// Healthy, then a latency ramp into an outage, repeated: the pattern a learner should pick up.
const rampThenOutage = (start: number): Sample[] => [
  ...series(start, start + 20_000, 500, (t) => ok(t, 100)),
  ...series(start + 20_000, start + 35_000, 500, (t) => ok(t, 100 + (t - start - 20_000) * 0.06)),
  ...series(start + 35_000, start + 45_000, 500, (t) => fail(t)),
];

describe('AdaptivePredictor', () => {
  it('starts out identical to the hand-set heuristic', () => {
    const samples = series(0, 20_000, 1000, (t) => ok(t, 150 + (t / 1000) * 20));
    const a = okPrediction(new AdaptivePredictor().predict(samples, 20_000));
    const h = okPrediction(new HeuristicPredictor().predict(samples, 20_000));
    expect(a.risk).toBeCloseTo(h.risk, 10);
    expect(a.learning).toMatchObject({ updates: 0, positives: 0, trust: 0.2 });
    expect(a.learning!.drift).toBeLessThan(1e-9);
  });

  it('learns only once a forecast horizon has fully passed', () => {
    const samples = series(0, 60_000, 1000, (t) => ok(t, 100));
    // Five samples (minSamples) by 4 s gives the first forecast; its outcome is known at 19 s.
    expect(okPrediction(replay(new AdaptivePredictor(), samples, 18_000)).learning!.updates).toBe(
      0,
    );
    const after = okPrediction(replay(new AdaptivePredictor(), samples, 19_000)).learning!;
    expect(after).toMatchObject({ updates: 1, positives: 0 });
  });

  it('labels an outcome positive when degradation follows within the horizon', () => {
    const p = new AdaptivePredictor();
    replay(p, rampThenOutage(0), 45_000);
    const status = p.status();
    expect(status.updates).toBeGreaterThan(0);
    expect(status.positives).toBeGreaterThan(0);
    expect(status.positives).toBeLessThanOrEqual(status.updates);
  });

  it('keeps every contribution equal to weight × value, so the forecast stays explainable', () => {
    const p = new AdaptivePredictor();
    const samples = Array.from({ length: 4 }, (_, i) => rampThenOutage(i * 60_000)).flat();
    const pred = okPrediction(replay(p, samples, 230_000));
    expect(pred.learning!.drift).toBeGreaterThan(0);
    expect(pred.contributors).toHaveLength(WEIGHT_NAMES.length);
    for (const c of pred.contributors) expect(c.contribution).toBeCloseTo(c.weight * c.value, 12);
    const z = p.config.bias + pred.contributors.reduce((s, c) => s + c.contribution, 0);
    expect(pred.risk).toBeCloseTo(1 / (1 + Math.exp(-z)), 12);
    expect(pred.learning!.trust).toBeGreaterThanOrEqual(0);
    expect(pred.learning!.trust).toBeLessThanOrEqual(1);
  });

  it('forecasts better than the hand-set prior on a network it has learned (prequential)', () => {
    // Seeds 1–3 are never used to choose the learning settings (those were chosen on 100–102).
    for (const seed of [1, 2, 3]) {
      const samples = synthesizeSession(Array(6).fill(SCENARIOS['degrading-network']), seed, {
        gapMs: 20_000,
      });
      const learned = evaluatePredictor(samples, new AdaptivePredictor()).metrics;
      const prior = evaluatePredictor(samples, new HeuristicPredictor()).metrics;
      expect(learned.brierScore!).toBeLessThan(prior.brierScore!);
      expect(learned.missedEvents).toBeLessThanOrEqual(prior.missedEvents);
    }
  });

  it('round-trips its learned model and rejects anything invalid', () => {
    const a = new AdaptivePredictor();
    replay(a, Array.from({ length: 3 }, (_, i) => rampThenOutage(i * 60_000)).flat(), 170_000);
    const saved = JSON.parse(JSON.stringify(a.exportModel())) as unknown;

    const b = new AdaptivePredictor();
    expect(b.importModel(saved)).toBe(true);
    expect(b.exportModel()).toEqual(a.exportModel());
    expect(b.config.weights).toEqual(a.config.weights);

    const c = new AdaptivePredictor();
    const before = c.exportModel();
    expect(c.importModel(null)).toBe(false);
    expect(c.importModel({ ...a.exportModel(), version: 1 })).toBe(false);
    expect(c.importModel({ ...a.exportModel(), trust: 2 })).toBe(false);
    expect(c.importModel({ ...a.exportModel(), bias: Number.NaN })).toBe(false);
    expect(c.importModel({ ...a.exportModel(), covariance: [[1]] })).toBe(false);
    expect(c.exportModel()).toEqual(before);
  });

  it('forgets everything on reset and behaves like the heuristic when learning is off', () => {
    const p = new AdaptivePredictor();
    const samples = Array.from({ length: 3 }, (_, i) => rampThenOutage(i * 60_000)).flat();
    replay(p, samples, 170_000);
    const probe = series(0, 20_000, 1000, (t) => ok(t, 150 + (t / 1000) * 20));
    const h = okPrediction(new HeuristicPredictor().predict(probe, 20_000));

    p.setLearningEnabled(false);
    const off = okPrediction(p.predict(probe, 20_000));
    expect(off.risk).toBeCloseTo(h.risk, 10);
    expect(off.learning).toBeUndefined();

    p.setLearningEnabled(true);
    p.resetLearning();
    expect(p.status()).toMatchObject({ updates: 0, positives: 0, trust: 0.2 });
    expect(p.status().drift).toBeLessThan(1e-9);
    expect(p.config.weights).toEqual(new HeuristicPredictor().config.weights);
  });
});

describe('synthesizeSamples', () => {
  it('is deterministic for a seed and follows the scenario', () => {
    const s = SCENARIOS['degrading-network'];
    const a = synthesizeSamples(s, { seed: 7 });
    expect(synthesizeSamples(s, { seed: 7 })).toEqual(a);
    expect(synthesizeSamples(s, { seed: 8 })).not.toEqual(a);
    // 70 s at one probe per 500 ms.
    expect(a).toHaveLength(140);
    // Sorted, healthy at the start, all failures during the outage (40–55 s).
    expect(a.every((x, i) => i === 0 || a[i - 1]!.t <= x.t)).toBe(true);
    expect(a.filter((x) => x.t < 10_000).every((x) => x.ok)).toBe(true);
    expect(a.filter((x) => x.t > 41_000 && x.t < 55_000 && !x.timeout).every((x) => !x.ok)).toBe(
      true,
    );
  });
});
