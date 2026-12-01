import { median } from '../monitor/features.js';
import type { Sample } from '../types.js';

export interface EventDefinition {
  /** Rolling window used to judge whether the network is degraded at time t (ms). */
  windowMs: number;
  /** Rolling median latency above this is degraded (ms). */
  latencyThresholdMs: number;
  /** Rolling failure rate above this is degraded. */
  failureRateThreshold: number;
  /** This many consecutive failures means offline (degraded). */
  offlineConsecutiveFailures: number;
}

export const DEFAULT_EVENT_DEFINITION: EventDefinition = {
  windowMs: 5_000,
  latencyThresholdMs: 800,
  failureRateThreshold: 0.3,
  offlineConsecutiveFailures: 3,
};

/**
 * Ground truth: is the network degraded at time t, judged only from samples in (t - window, t]?
 * Degraded = rolling median latency > threshold, or failure rate > threshold, or offline.
 */
export function isDegradedAt(
  samples: readonly Sample[],
  t: number,
  def: EventDefinition = DEFAULT_EVENT_DEFINITION,
): boolean {
  const window = samples.filter((s) => s.t <= t && s.t > t - def.windowMs);
  if (window.length === 0) return false;
  const failures = window.filter((s) => !s.ok).length;
  if (failures / window.length > def.failureRateThreshold) return true;
  let trailing = 0;
  for (let i = window.length - 1; i >= 0 && !window[i]!.ok; i--) trailing++;
  if (trailing >= def.offlineConsecutiveFailures) return true;
  const p50 = median(window.filter((s) => s.ok && s.latencyMs !== null).map((s) => s.latencyMs!));
  return p50 !== null && p50 > def.latencyThresholdMs;
}

export interface DegradationEvent {
  start: number;
  /** First evaluation time at which the network was no longer degraded (null if it never recovered). */
  end: number | null;
}

/** Evaluates `isDegradedAt` on a fixed grid and returns contiguous degraded intervals. */
export function detectEvents(
  samples: readonly Sample[],
  times: readonly number[],
  def: EventDefinition = DEFAULT_EVENT_DEFINITION,
): { events: DegradationEvent[]; degraded: boolean[] } {
  const degraded = times.map((t) => isDegradedAt(samples, t, def));
  const events: DegradationEvent[] = [];
  let open: DegradationEvent | null = null;
  degraded.forEach((d, i) => {
    const t = times[i]!;
    if (d && !open) {
      open = { start: t, end: null };
      events.push(open);
    } else if (!d && open) {
      open.end = t;
      open = null;
    }
  });
  return { events, degraded };
}
