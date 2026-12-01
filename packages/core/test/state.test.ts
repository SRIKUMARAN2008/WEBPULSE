import { describe, expect, it } from 'vitest';
import { computeFeatures } from '../src/monitor/features.js';
import { HeuristicPredictor } from '../src/prediction/heuristic.js';
import { classify } from '../src/state/classify.js';
import { initialMachineState, step, type MachineState } from '../src/state/machine.js';
import type { ObservedMode } from '../src/types.js';
import { fail, ok, series } from './helpers.js';

const predictor = new HeuristicPredictor();

function classifyAt(samples: ReturnType<typeof series>, now: number, offline = false) {
  return classify(
    computeFeatures(samples, now),
    predictor.predict(samples, now),
    undefined,
    offline,
  );
}

describe('classify', () => {
  it('HEALTHY on a fast, reliable network', () => {
    expect(
      classifyAt(
        series(0, 20_000, 1000, (t) => ok(t, 80)),
        20_000,
      ).mode,
    ).toBe('HEALTHY');
  });

  it('OFFLINE after consecutive failures or when the browser says so', () => {
    const s = [
      ...series(0, 10_000, 1000, (t) => ok(t, 80)),
      fail(10_000),
      fail(11_000),
      fail(12_000),
    ];
    expect(classifyAt(s, 12_000).mode).toBe('OFFLINE');
    expect(
      classifyAt(
        series(0, 5000, 1000, (t) => ok(t, 80)),
        5000,
        true,
      ).mode,
    ).toBe('OFFLINE');
  });

  it('DEGRADED on high median latency', () => {
    expect(
      classifyAt(
        series(0, 20_000, 1000, (t) => ok(t, 1000)),
        20_000,
      ).mode,
    ).not.toBe('HEALTHY');
    const c = classifyAt(
      series(0, 20_000, 1000, (t) => ok(t, 1000)),
      20_000,
    );
    expect(['DEGRADED', 'CRITICAL']).toContain(c.mode);
    expect(c.reasons.some((r) => r.includes('median latency'))).toBe(true);
  });

  it('CRITICAL on very high latency', () => {
    expect(
      classifyAt(
        series(0, 20_000, 1000, (t) => ok(t, 2500)),
        20_000,
      ).mode,
    ).toBe('CRITICAL');
  });

  it('escalates on forecast risk before latency crosses the threshold', () => {
    const s = series(0, 20_000, 1000, (t) => ok(t, 150 + (t / 1000) * 20));
    const c = classifyAt(s, 20_000);
    expect(['DEGRADED', 'CRITICAL']).toContain(c.mode);
    expect(c.reasons.some((r) => r.startsWith('forecast risk'))).toBe(true);
  });
});

function run(start: MachineState, observations: ObservedMode[], stepMs = 1000) {
  let state = start;
  const modes: string[] = [];
  let t = start.since;
  for (const o of observations) {
    t += stepMs;
    state = step(state, o, t).state;
    modes.push(state.mode);
  }
  return { state, modes };
}

describe('state machine', () => {
  it('ignores a single bad evaluation (no flapping)', () => {
    const { modes } = run(initialMachineState(0), ['DEGRADED', 'HEALTHY', 'DEGRADED', 'HEALTHY']);
    expect(modes.every((m) => m === 'HEALTHY')).toBe(true);
  });

  it('escalates after k consecutive bad evaluations', () => {
    const { modes } = run(initialMachineState(0), ['DEGRADED', 'DEGRADED']);
    expect(modes).toEqual(['HEALTHY', 'DEGRADED']);
  });

  it('goes OFFLINE immediately', () => {
    const r = step(initialMachineState(0), 'OFFLINE', 1000);
    expect(r.state.mode).toBe('OFFLINE');
    expect(r.transition).toMatchObject({ from: 'HEALTHY', to: 'OFFLINE' });
  });

  it('de-escalates only after the cooldown and m good evaluations', () => {
    const degraded = initialMachineState(0, 'DEGRADED');
    // 3 good evaluations 1 s apart: count reached but the 5 s cooldown has not passed.
    expect(run(degraded, ['HEALTHY', 'HEALTHY', 'HEALTHY']).state.mode).toBe('DEGRADED');
    // Continued good evaluations pass the cooldown.
    expect(run(degraded, Array<ObservedMode>(6).fill('HEALTHY')).state.mode).toBe('HEALTHY');
  });

  it('de-escalates to the worst mode seen during the improving streak', () => {
    const r = run(initialMachineState(0, 'CRITICAL'), [
      'HEALTHY',
      'STABLE',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
    ]);
    expect(r.state.mode).toBe('RECOVERING');
  });

  it('goes OFFLINE -> RECOVERING -> HEALTHY', () => {
    const offline = initialMachineState(0, 'OFFLINE');
    const r = run(offline, [
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
    ]);
    expect(r.modes[0]).toBe('RECOVERING');
    expect(r.state.mode).toBe('HEALTHY');
    expect(r.modes.indexOf('HEALTHY')).toBeGreaterThan(3);
  });

  it('falls back from RECOVERING to OFFLINE if connectivity drops again', () => {
    const r = run(initialMachineState(0, 'OFFLINE'), ['HEALTHY', 'OFFLINE']);
    expect(r.modes).toEqual(['RECOVERING', 'OFFLINE']);
  });

  it('a mixed recovery settles on the worst mode seen', () => {
    const r = run(
      initialMachineState(0, 'RECOVERING'),
      Array<ObservedMode>(5).fill('HEALTHY').concat(['STABLE', 'HEALTHY', 'HEALTHY']),
    );
    expect(r.state.mode).toBe('HEALTHY');
    const r2 = run(initialMachineState(0, 'RECOVERING'), [
      'DEGRADED',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
      'HEALTHY',
    ]);
    expect(r2.state.mode).toBe('DEGRADED');
  });
});
