import type { Features, Sample } from '../types.js';

export interface FeatureConfig {
  shortWindowMs: number;
  longWindowMs: number;
  /** Smoothing factor for the EWMA, in (0, 1]. Higher means more weight on recent samples. */
  ewmaAlpha: number;
}

export const DEFAULT_FEATURE_CONFIG: FeatureConfig = {
  shortWindowMs: 10_000,
  longWindowMs: 60_000,
  ewmaAlpha: 0.3,
};

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function stdDev(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function ewma(values: readonly number[], alpha: number): number | null {
  if (values.length === 0) return null;
  let acc = values[0]!;
  for (let i = 1; i < values.length; i++) acc = alpha * values[i]! + (1 - alpha) * acc;
  return acc;
}

/** Least-squares slope of y over x. Needs at least 2 points with distinct x values. */
function slope(points: readonly { x: number; y: number }[]): number | null {
  if (points.length < 2) return null;
  const n = points.length;
  const meanX = points.reduce((s, p) => s + p.x, 0) / n;
  const meanY = points.reduce((s, p) => s + p.y, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.x - meanX) * (p.y - meanY);
    den += (p.x - meanX) ** 2;
  }
  return den === 0 ? null : num / den;
}

function failureRate(samples: readonly Sample[]): number {
  if (samples.length === 0) return 0;
  return samples.filter((s) => !s.ok).length / samples.length;
}

/**
 * Computes windowed features. Only samples with t <= now are used, so a caller can stream a
 * full history in time order without leaking future data into a prediction.
 * `samples` must be sorted by t, ascending.
 */
export function computeFeatures(
  samples: readonly Sample[],
  now: number,
  config: FeatureConfig = DEFAULT_FEATURE_CONFIG,
): Features {
  const visible = samples.filter((s) => s.t <= now);
  const long = visible.filter((s) => s.t > now - config.longWindowMs);
  const short = long.filter((s) => s.t > now - config.shortWindowMs);

  const shortLatencies = short
    .filter((s) => s.ok && s.latencyMs !== null)
    .map((s) => s.latencyMs as number);
  const longLatencyPoints = long
    .filter((s) => s.ok && s.latencyMs !== null)
    .map((s) => ({ x: s.t / 1000, y: s.latencyMs as number }));

  let consecutiveFailures = 0;
  for (let i = visible.length - 1; i >= 0 && !visible[i]!.ok; i--) consecutiveFailures++;

  const failureRateShort = failureRate(short);
  const failureRateLong = failureRate(long);
  const newest = visible[visible.length - 1];

  return {
    t: now,
    shortCount: short.length,
    longCount: long.length,
    ewmaLatencyMs: ewma(shortLatencies, config.ewmaAlpha),
    p50LatencyMs: median(shortLatencies),
    latencySlopeMsPerS: slope(longLatencyPoints),
    jitterMs: stdDev(shortLatencies),
    failureRateShort,
    failureRateLong,
    failureRateDelta: failureRateShort - failureRateLong,
    timeoutRateShort: short.length === 0 ? 0 : short.filter((s) => s.timeout).length / short.length,
    consecutiveFailures,
    lastSampleAgeMs: newest ? now - newest.t : null,
  };
}
