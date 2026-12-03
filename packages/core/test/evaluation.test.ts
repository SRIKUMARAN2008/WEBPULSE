import { describe, expect, it } from 'vitest';
import { detectEvents, isDegradedAt } from '../src/evaluation/events.js';
import { evaluatePredictor, scorePredictions } from '../src/evaluation/metrics.js';
import { HeuristicPredictor } from '../src/prediction/heuristic.js';
import type { Predictor } from '../src/prediction/predictor.js';
import { profileAt, SCENARIOS, scenarioDuration } from '../src/simulation/scenarios.js';
import type { Sample } from '../src/types.js';
import { fail, ok, series } from './helpers.js';

const OPTS = {
  horizonMs: 15_000,
  riskThreshold: 0.6,
  stepMs: 1000,
  event: {
    windowMs: 5000,
    latencyThresholdMs: 800,
    failureRateThreshold: 0.3,
    offlineConsecutiveFailures: 3,
  },
};

describe('events', () => {
  it('flags high latency, high failure rate and offline', () => {
    expect(
      isDegradedAt(
        series(0, 5000, 1000, (t) => ok(t, 100)),
        4000,
      ),
    ).toBe(false);
    expect(
      isDegradedAt(
        series(0, 5000, 1000, (t) => ok(t, 900)),
        4000,
      ),
    ).toBe(true);
    expect(
      isDegradedAt(
        series(0, 5000, 1000, (t, i) => (i < 2 ? fail(t) : ok(t, 100))),
        4000,
      ),
    ).toBe(true);
    expect(isDegradedAt([], 0)).toBe(false);
  });

  it('detects contiguous event intervals', () => {
    const samples = [
      ...series(0, 10_000, 1000, (t) => ok(t, 100)),
      ...series(10_000, 15_000, 1000, (t) => fail(t)),
      ...series(15_000, 30_000, 1000, (t) => ok(t, 100)),
    ];
    const times = series(0, 30_000, 1000, (t) => ok(t, 0)).map((s) => s.t);
    const { events } = detectEvents(samples, times);
    expect(events).toHaveLength(1);
    expect(events[0]!.start).toBe(11_000); // 2 of 2 failures in window > 30 %
    expect(events[0]!.end).not.toBeNull();
  });
});

describe('scorePredictions', () => {
  it('labels TP, FP, FN and TN and computes the metrics', () => {
    const preds = [
      { t: 0, risk: 0.9 }, // event at 10 s within (0, 15] -> TP
      { t: 1000, risk: 0.1 }, // event within horizon but low risk -> FN
      { t: 30_000, risk: 0.9 }, // no event in (30, 45] -> FP
      { t: 31_000, risk: 0.1 }, // TN
    ];
    const m = scorePredictions(preds, () => false, [10_000], 100_000, OPTS);
    expect(m).toMatchObject({
      truePositives: 1,
      falseNegatives: 1,
      falsePositives: 1,
      trueNegatives: 1,
      labelled: 4,
      events: 1,
      missedEvents: 0,
    });
    expect(m.precision).toBe(0.5);
    expect(m.recall).toBe(0.5);
    expect(m.f1).toBe(0.5);
    expect(m.falseAlarmRate).toBe(0.5);
    expect(m.meanLeadTimeMs).toBe(10_000);
    // Brier: ((0.9-1)² + (0.1-1)² + (0.9-0)² + (0.1-0)²) / 4 = 0.41
    expect(m.brierScore).toBeCloseTo(0.41, 10);
    expect(m.logLoss).toBeCloseTo((-2 * Math.log(0.9) - 2 * Math.log(0.1)) / 4, 10);
  });

  it('returns N/A (null) instead of inventing numbers', () => {
    const m = scorePredictions([{ t: 0, risk: 0.1 }], () => false, [], 100_000, OPTS);
    expect(m.precision).toBeNull(); // no positive predictions
    expect(m.recall).toBeNull(); // no actual events
    expect(m.f1).toBeNull();
    expect(m.meanLeadTimeMs).toBeNull();
    expect(m.falseAlarmRate).toBe(0);
    expect(scorePredictions([], () => false, [], 100_000, OPTS).brierScore).toBeNull();
  });

  it('skips insufficient, during-event and censored predictions', () => {
    const m = scorePredictions(
      [
        { t: 0, risk: null },
        { t: 5000, risk: 0.9 },
        { t: 95_000, risk: 0.9 },
      ],
      (t) => t === 5000,
      [],
      100_000,
      OPTS,
    );
    expect(m).toMatchObject({ insufficient: 1, duringEvent: 1, censored: 1, labelled: 0 });
  });
});

describe('evaluatePredictor', () => {
  it('never shows the predictor samples from the future (no leakage)', () => {
    const samples = series(0, 30_000, 500, (t) => ok(t, 100));
    let violations = 0;
    const spy: Predictor = {
      name: 'spy',
      predict(past, now) {
        if (past.some((s) => s.t > now)) violations++;
        return {
          status: 'INSUFFICIENT_EVIDENCE',
          t: now,
          horizonS: 15,
          sampleCount: 0,
          minSamples: 5,
        };
      },
    };
    evaluatePredictor(samples, spy, OPTS);
    expect(violations).toBe(0);
  });

  it('warns ahead of a ramp-then-outage and reports positive lead time', () => {
    const samples: Sample[] = [
      ...series(0, 20_000, 500, (t) => ok(t, 100)),
      ...series(20_000, 40_000, 500, (t) => ok(t, 100 + (t - 20_000) * 0.05)), // up to 1100 ms
      ...series(40_000, 50_000, 500, (t) => fail(t, true)),
      ...series(50_000, 80_000, 500, (t) => ok(t, 100)),
    ];
    const { metrics } = evaluatePredictor(samples, new HeuristicPredictor(), OPTS);
    expect(metrics.events).toBeGreaterThanOrEqual(1);
    expect(metrics.truePositives).toBeGreaterThan(0);
    expect(metrics.meanLeadTimeMs).not.toBeNull();
    expect(metrics.meanLeadTimeMs!).toBeGreaterThan(0);
  });

  it('handles an empty stream', () => {
    expect(evaluatePredictor([], new HeuristicPredictor(), OPTS).metrics.labelled).toBe(0);
  });
});

describe('scenarios', () => {
  const s = SCENARIOS['degrading-network'];

  it('has the documented 70 s timeline', () => {
    expect(scenarioDuration(s)).toBe(70_000);
  });

  it('interpolates ramps and holds the last phase after the end', () => {
    expect(profileAt(s, 0).phaseName).toBe('healthy');
    const mid = profileAt(s, 22_500);
    expect(mid.phaseName).toBe('ramp');
    expect(mid.profile.latencyMs).toBeCloseTo((40 + 1500) / 2);
    expect(profileAt(s, 45_000).profile.offline).toBe(true);
    const after = profileAt(s, 1e9);
    expect(after.done).toBe(true);
    expect(after.phaseName).toBe('recovery');
  });
});
