import type { Scenario, SimProfile } from '../schemas.js';

const p = (over: Partial<SimProfile>): SimProfile => ({
  latencyMs: 0,
  jitterMs: 0,
  failureRate: 0,
  timeoutRate: 0,
  offline: false,
  ...over,
});

export const SIM_PRESETS = {
  normal: p({}),
  'increased-latency': p({ latencyMs: 400, jitterMs: 100 }),
  'high-latency': p({ latencyMs: 1500, jitterMs: 400 }),
  'random-failures': p({ latencyMs: 100, jitterMs: 50, failureRate: 0.3 }),
  intermittent: p({ latencyMs: 300, jitterMs: 250, failureRate: 0.25, timeoutRate: 0.1 }),
  disconnect: p({ offline: true }),
} as const satisfies Record<string, SimProfile>;
export type SimPresetName = keyof typeof SIM_PRESETS;

const healthy = p({ latencyMs: 40, jitterMs: 20 });

export const SCENARIOS = {
  'degrading-network': {
    name: 'degrading-network',
    description: 'Healthy, then latency ramps up, then flaky, then a full outage, then recovery.',
    phases: [
      { name: 'healthy', durationMs: 15_000, from: healthy },
      {
        name: 'ramp',
        durationMs: 15_000,
        from: healthy,
        to: p({ latencyMs: 1500, jitterMs: 200 }),
      },
      {
        name: 'flaky',
        durationMs: 10_000,
        from: p({ latencyMs: 1500, jitterMs: 400, failureRate: 0.4, timeoutRate: 0.1 }),
      },
      { name: 'outage', durationMs: 15_000, from: p({ offline: true }) },
      { name: 'recovery', durationMs: 15_000, from: healthy },
    ],
  },
  'flaky-commute': {
    name: 'flaky-commute',
    description: 'Short outages between stretches of jittery connectivity, like a train ride.',
    phases: [
      { name: 'ok', durationMs: 10_000, from: p({ latencyMs: 120, jitterMs: 60 }) },
      { name: 'tunnel', durationMs: 6_000, from: p({ offline: true }) },
      {
        name: 'jittery',
        durationMs: 10_000,
        from: p({ latencyMs: 600, jitterMs: 500, failureRate: 0.15 }),
      },
      { name: 'tunnel', durationMs: 8_000, from: p({ offline: true }) },
      { name: 'ok', durationMs: 10_000, from: p({ latencyMs: 120, jitterMs: 60 }) },
    ],
  },
  recovery: {
    name: 'recovery',
    description: 'Starts disconnected, then the network comes back.',
    phases: [
      { name: 'outage', durationMs: 10_000, from: p({ offline: true }) },
      { name: 'recovery', durationMs: 20_000, from: healthy },
    ],
  },
} as const satisfies Record<string, Scenario>;
export type ScenarioName = keyof typeof SCENARIOS;

export function scenarioDuration(scenario: Scenario): number {
  return scenario.phases.reduce((s, ph) => s + ph.durationMs, 0);
}

export interface ScenarioPosition {
  profile: SimProfile;
  phaseIndex: number;
  phaseName: string;
  /** Progress within the current phase, from 0 to 1. */
  phaseProgress: number;
  done: boolean;
}

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

/** The injected profile at `elapsedMs` into a scenario. After the end, the last phase holds. */
export function profileAt(scenario: Scenario, elapsedMs: number): ScenarioPosition {
  let start = 0;
  for (let i = 0; i < scenario.phases.length; i++) {
    const ph = scenario.phases[i]!;
    if (elapsedMs < start + ph.durationMs) {
      const f = Math.max(0, (elapsedMs - start) / ph.durationMs);
      const to = ph.to;
      const profile: SimProfile = to
        ? {
            latencyMs: lerp(ph.from.latencyMs, to.latencyMs, f),
            jitterMs: lerp(ph.from.jitterMs, to.jitterMs, f),
            failureRate: lerp(ph.from.failureRate, to.failureRate, f),
            timeoutRate: lerp(ph.from.timeoutRate, to.timeoutRate, f),
            offline: ph.from.offline,
          }
        : { ...ph.from };
      return { profile, phaseIndex: i, phaseName: ph.name, phaseProgress: f, done: false };
    }
    start += ph.durationMs;
  }
  const last = scenario.phases[scenario.phases.length - 1]!;
  return {
    profile: { ...(last.to ?? last.from) },
    phaseIndex: scenario.phases.length - 1,
    phaseName: last.name,
    phaseProgress: 1,
    done: true,
  };
}
