import type { Features, ObservedMode, Prediction } from '../types.js';

export interface ClassifyThresholds {
  /** Median latency at or above this is DEGRADED (ms). */
  degradedLatencyMs: number;
  /** Median latency at or above this is CRITICAL (ms). */
  criticalLatencyMs: number;
  /** Short-window failure rate at or above this is DEGRADED. */
  degradedFailureRate: number;
  /** Short-window failure rate at or above this is CRITICAL. */
  criticalFailureRate: number;
  /** Consecutive failed requests that mean OFFLINE. */
  offlineConsecutiveFailures: number;
  /** Risk at or above this escalates to DEGRADED before the network actually degrades. */
  degradedRisk: number;
  /** Risk at or above this escalates to CRITICAL (offline-first). */
  criticalRisk: number;
  /** Risk at or above this is STABLE rather than HEALTHY. */
  stableRisk: number;
  /** Minimum confidence for the forecast to influence the mode. */
  minConfidence: number;
}

export const DEFAULT_THRESHOLDS: ClassifyThresholds = {
  degradedLatencyMs: 800,
  criticalLatencyMs: 2000,
  degradedFailureRate: 0.2,
  criticalFailureRate: 0.5,
  offlineConsecutiveFailures: 3,
  degradedRisk: 0.6,
  criticalRisk: 0.85,
  stableRisk: 0.3,
  minConfidence: 0.4,
};

export interface Classification {
  mode: ObservedMode;
  reasons: string[];
}

/**
 * Rule-based classification of the latest window, optionally raised by a confident forecast.
 * Current-state detection (latency/failures) and the forecast (risk) are reported as
 * separate reasons so the UI can tell "is degraded" from "is predicted to degrade".
 */
export function classify(
  f: Features,
  prediction: Prediction,
  thresholds: ClassifyThresholds = DEFAULT_THRESHOLDS,
  browserOffline = false,
): Classification {
  const th = thresholds;
  if (browserOffline) return { mode: 'OFFLINE', reasons: ['browser reports no network'] };
  if (f.consecutiveFailures >= th.offlineConsecutiveFailures) {
    return { mode: 'OFFLINE', reasons: [`${f.consecutiveFailures} consecutive failed requests`] };
  }

  const p50 = f.p50LatencyMs;
  const risk =
    prediction.status === 'OK' && prediction.confidence >= th.minConfidence
      ? prediction.risk
      : null;

  const critical: string[] = [];
  if (f.failureRateShort >= th.criticalFailureRate) {
    critical.push(`failure rate ${pct(f.failureRateShort)}`);
  }
  if (p50 !== null && p50 >= th.criticalLatencyMs) critical.push(`median latency ${ms(p50)}`);
  if (risk !== null && risk >= th.criticalRisk) critical.push(`forecast risk ${pct(risk)}`);
  if (critical.length > 0) return { mode: 'CRITICAL', reasons: critical };

  const degraded: string[] = [];
  if (f.failureRateShort >= th.degradedFailureRate) {
    degraded.push(`failure rate ${pct(f.failureRateShort)}`);
  }
  if (p50 !== null && p50 >= th.degradedLatencyMs) degraded.push(`median latency ${ms(p50)}`);
  if (risk !== null && risk >= th.degradedRisk) degraded.push(`forecast risk ${pct(risk)}`);
  if (degraded.length > 0) return { mode: 'DEGRADED', reasons: degraded };

  const stable: string[] = [];
  if (f.failureRateShort > 0) stable.push(`some failures (${pct(f.failureRateShort)})`);
  if (f.jitterMs !== null && f.jitterMs > th.degradedLatencyMs * 0.25) {
    stable.push(`jitter ${ms(f.jitterMs)}`);
  }
  if (risk !== null && risk >= th.stableRisk) stable.push(`forecast risk ${pct(risk)}`);
  if (stable.length > 0) return { mode: 'STABLE', reasons: stable };

  return { mode: 'HEALTHY', reasons: ['latency and failure rate normal'] };
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const ms = (v: number): string => `${Math.round(v)} ms`;
