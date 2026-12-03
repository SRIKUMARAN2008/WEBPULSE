import type { Predictor } from '../prediction/predictor.js';
import { createRng } from '../rng.js';
import type { Scenario } from '../schemas.js';
import { profileAt, scenarioDuration } from '../simulation/scenarios.js';
import type { Sample } from '../types.js';
import {
  DEFAULT_EVALUATION_OPTIONS,
  evaluatePredictor,
  type EvaluationOptions,
  type PredictionMetrics,
} from './metrics.js';

export interface SyntheticOptions {
  seed: number;
  /** Timestamp of the first request (ms). */
  startT?: number;
  /** One probe every this many ms. */
  intervalMs?: number;
  /** Round trip of a healthy request before any injected delay (ms). */
  baseRttMs?: number;
  /** Client timeout: a hung request fails after this long (ms). */
  timeoutMs?: number;
}

/**
 * The samples a client's monitor would record under a scenario, without running a server. Uses
 * the same fault model as the server's simulation middleware: delay = latency ± jitter, HTTP 503
 * at `failureRate`, hangs past the client timeout at `timeoutRate`, and dropped connections while
 * offline. Deterministic for a seed, so forecasters can be compared on identical streams.
 */
export function synthesizeSamples(scenario: Scenario, options: SyntheticOptions): Sample[] {
  const { seed, startT = 0, intervalMs = 500, baseRttMs = 30, timeoutMs = 8_000 } = options;
  const rng = createRng(seed);
  const out: Sample[] = [];
  const duration = scenarioDuration(scenario);
  for (let elapsed = 0; elapsed < duration; elapsed += intervalMs) {
    const { profile } = profileAt(scenario, elapsed);
    const start = startT + elapsed;
    const [rTimeout, rJitter, rFail] = [rng(), rng(), rng()];
    if (profile.offline) {
      out.push({ t: start + 5, latencyMs: null, ok: false, timeout: false, kind: 'probe' });
    } else if (rTimeout < profile.timeoutRate) {
      out.push({ t: start + timeoutMs, latencyMs: null, ok: false, timeout: true, kind: 'probe' });
    } else {
      const delay = Math.max(0, profile.latencyMs + (rJitter * 2 - 1) * profile.jitterMs);
      const latencyMs = Math.round(baseRttMs + delay);
      const ok = rFail >= profile.failureRate;
      out.push({
        t: start + latencyMs,
        latencyMs,
        ok,
        timeout: false,
        kind: 'probe',
        status: ok ? 200 : 503,
      });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Several scenarios back to back (with `gapMs` of their last phase held in between), as one session. */
export function synthesizeSession(
  scenarios: readonly Scenario[],
  seed: number,
  options: Omit<SyntheticOptions, 'seed' | 'startT'> & { gapMs?: number } = {},
): Sample[] {
  const { gapMs = 0, ...rest } = options;
  const out: Sample[] = [];
  let t = 0;
  scenarios.forEach((scenario, i) => {
    const padded: Scenario =
      gapMs > 0
        ? {
            ...scenario,
            phases: [
              ...scenario.phases,
              {
                name: 'gap',
                durationMs: gapMs,
                from: scenario.phases.at(-1)!.to ?? scenario.phases.at(-1)!.from,
              },
            ],
          }
        : scenario;
    out.push(...synthesizeSamples(padded, { ...rest, seed: seed * 1000 + i, startT: t }));
    t += scenarioDuration(padded);
  });
  return out.sort((a, b) => a.t - b.t);
}

export interface ForecastComparison {
  name: string;
  metrics: PredictionMetrics;
}

/**
 * Prequential ("test-then-train") comparison: each predictor sees the same stream in time order,
 * forecasts at every step, and is scored on outcomes it could not have seen when it forecast.
 * A learning predictor learns as it goes, exactly as it would on a device.
 */
export function compareForecasters(
  samples: readonly Sample[],
  makePredictors: () => Predictor[],
  options: EvaluationOptions = DEFAULT_EVALUATION_OPTIONS,
): ForecastComparison[] {
  return makePredictors().map((p) => ({
    name: p.name,
    metrics: evaluatePredictor(samples, p, options).metrics,
  }));
}
