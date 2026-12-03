import {
  computeFeatures,
  DEFAULT_FEATURE_CONFIG,
  type FeatureConfig,
} from '../monitor/features.js';
import type { Contributor, Features, Prediction, RiskCategory, Sample } from '../types.js';
import type { Predictor } from './predictor.js';

export interface HeuristicConfig {
  features: FeatureConfig;
  /** Forecast horizon in seconds. */
  horizonS: number;
  /** Minimum samples in the long window before a forecast is made. */
  minSamples: number;
  /** Latency considered normal (ms); the latency feature is 0 at or below this. */
  baselineLatencyMs: number;
  /** Latency that counts as degraded (ms). */
  degradedLatencyMs: number;
  /** Logit bias: the risk when every feature is 0 is logistic(bias). */
  bias: number;
  /** Time-to-threshold estimates beyond this are reported as null (no meaningful trend). */
  maxTimeToThresholdS: number;
  weights: {
    latencyLevel: number;
    projectedLatency: number;
    latencyTrend: number;
    jitter: number;
    failureRate: number;
    failureRateRising: number;
    timeoutRate: number;
    consecutiveFailures: number;
    /**
     * Failures anywhere in the last minute. Weight 0 here (the hand-set score ignores it); the
     * self-learning predictor can give it weight on networks where outages recur, like a train
     * line with tunnels.
     */
    recentTrouble: number;
  };
}

export const DEFAULT_HEURISTIC_CONFIG: HeuristicConfig = {
  features: DEFAULT_FEATURE_CONFIG,
  horizonS: 15,
  minSamples: 5,
  baselineLatencyMs: 150,
  degradedLatencyMs: 800,
  bias: -4,
  maxTimeToThresholdS: 60,
  weights: {
    latencyLevel: 1.5,
    projectedLatency: 3,
    latencyTrend: 1.5,
    jitter: 1,
    failureRate: 5,
    failureRateRising: 1.5,
    timeoutRate: 2,
    consecutiveFailures: 2.5,
    recentTrouble: 0,
  },
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const logistic = (z: number): number => 1 / (1 + Math.exp(-z));

export function categorise(risk: number): RiskCategory {
  if (risk < 0.3) return 'low';
  if (risk < 0.6) return 'elevated';
  if (risk < 0.85) return 'high';
  return 'severe';
}

/** Normalised feature values (mostly in [0, 1]) that feed the risk score. */
export function normaliseFeatures(
  f: Features,
  cfg: HeuristicConfig,
): Record<keyof HeuristicConfig['weights'], number> {
  const span = cfg.degradedLatencyMs - cfg.baselineLatencyMs;
  const latency = f.ewmaLatencyMs ?? cfg.baselineLatencyMs;
  // Latency change expected over the horizon if the current trend continues.
  const projectedRise = (f.latencySlopeMsPerS ?? 0) * cfg.horizonS;
  const projected = latency + Math.max(0, projectedRise);
  return {
    latencyLevel: clamp((latency - cfg.baselineLatencyMs) / span, 0, 1),
    projectedLatency: clamp((projected - cfg.baselineLatencyMs) / span, 0, 1.5),
    latencyTrend: clamp(projectedRise / span, -1, 1),
    jitter: clamp((f.jitterMs ?? 0) / (span / 2), 0, 1),
    failureRate: clamp(f.failureRateShort / 0.5, 0, 1),
    failureRateRising: clamp(f.failureRateDelta / 0.3, -1, 1),
    timeoutRate: clamp(f.timeoutRateShort / 0.3, 0, 1),
    consecutiveFailures: clamp(f.consecutiveFailures / 3, 0, 1),
    recentTrouble: clamp(f.failureRateLong / 0.3, 0, 1),
  };
}

/**
 * Explainable statistical forecaster.
 * risk = logistic(bias + sum(weight_i * normalisedFeature_i)); each term is returned as a
 * contributor so the UI can show why the risk is what it is.
 */
export class HeuristicPredictor implements Predictor {
  readonly name: string = 'heuristic-logistic-v1';
  readonly config: HeuristicConfig;

  constructor(config: Partial<HeuristicConfig> = {}) {
    this.config = {
      ...DEFAULT_HEURISTIC_CONFIG,
      ...config,
      weights: { ...DEFAULT_HEURISTIC_CONFIG.weights, ...config.weights },
      features: { ...DEFAULT_HEURISTIC_CONFIG.features, ...config.features },
    };
  }

  predict(samples: readonly Sample[], now: number): Prediction {
    const features = computeFeatures(samples, now, this.config.features);
    return this.predictFromFeatures(features);
  }

  predictFromFeatures(f: Features): Prediction {
    const cfg = this.config;
    if (f.longCount < cfg.minSamples) {
      return {
        status: 'INSUFFICIENT_EVIDENCE',
        t: f.t,
        horizonS: cfg.horizonS,
        sampleCount: f.longCount,
        minSamples: cfg.minSamples,
      };
    }

    const values = normaliseFeatures(f, cfg);
    const contributors: Contributor[] = (
      Object.keys(cfg.weights) as (keyof HeuristicConfig['weights'])[]
    ).map((feature) => {
      const weight = cfg.weights[feature];
      const value = values[feature];
      return { feature, value, weight, contribution: weight * value };
    });
    contributors.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

    const z = cfg.bias + contributors.reduce((s, c) => s + c.contribution, 0);
    const risk = logistic(z);

    return {
      status: 'OK',
      t: f.t,
      horizonS: cfg.horizonS,
      risk,
      category: categorise(risk),
      confidence: this.confidence(f),
      contributors,
      timeToThresholdS: this.timeToThreshold(f),
      sampleCount: f.longCount,
    };
  }

  /** Grows with sample count (saturating at 3x minSamples) and falls with relative jitter. */
  private confidence(f: Features): number {
    const sampleFactor = Math.min(1, f.longCount / (this.config.minSamples * 3));
    const cv = f.jitterMs !== null && f.ewmaLatencyMs ? f.jitterMs / f.ewmaLatencyMs : 0;
    const stability = 1 / (1 + cv);
    return clamp(sampleFactor * (0.5 + 0.5 * stability), 0, 1);
  }

  /** Extrapolates the latency trend to the degraded threshold. */
  private timeToThreshold(f: Features): number | null {
    if (f.ewmaLatencyMs === null) return null;
    if (f.ewmaLatencyMs >= this.config.degradedLatencyMs) return 0;
    const s = f.latencySlopeMsPerS;
    if (s === null || s <= 0) return null;
    const seconds = (this.config.degradedLatencyMs - f.ewmaLatencyMs) / s;
    return seconds <= this.config.maxTimeToThresholdS ? seconds : null;
  }
}
