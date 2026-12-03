import {
  DEFAULT_EVENT_DEFINITION,
  isDegradedAt,
  type EventDefinition,
} from '../evaluation/events.js';
import { computeFeatures } from '../monitor/features.js';
import type { LearningStatus, Prediction, Sample } from '../types.js';
import {
  DEFAULT_HEURISTIC_CONFIG,
  HeuristicPredictor,
  normaliseFeatures,
  type HeuristicConfig,
} from './heuristic.js';

export type WeightName = keyof HeuristicConfig['weights'];
export const WEIGHT_NAMES = Object.keys(DEFAULT_HEURISTIC_CONFIG.weights) as WeightName[];

export interface LearningConfig {
  /** Prior variance of each feature weight around its hand-set value: how far evidence may move it. */
  priorVariance: number;
  /** Prior variance of the bias. */
  biasPriorVariance: number;
  /**
   * Covariance inflation per update (in (0, 1]): 1 never forgets, lower values keep tracking a
   * network whose behaviour changes (a new Wi-Fi, a different train line).
   */
  forgetting: number;
  /** Floor on the curvature p(1-p) of an update, so confident mistakes still teach something. */
  minCurvature: number;
  /** One forecast per this many ms is kept for learning, and outcomes are checked on this grid. */
  labelStepMs: number;
  /** Forecasts waiting for their outcome; the oldest are dropped past this. */
  maxPending: number;
  /** Every learned weight and the bias stay within ± this (a guard, rarely reached). */
  maxAbsWeight: number;
  /** Trust in the learned model before any outcome is seen, in [0, 1]. */
  initialTrust: number;
  /**
   * Fixed-share rate of the trust update: each outcome, this share of trust moves back towards
   * the other model, so trust can swing quickly when the network changes character.
   */
  trustShare: number;
}

export const DEFAULT_LEARNING_CONFIG: LearningConfig = {
  priorVariance: 1,
  biasPriorVariance: 1,
  forgetting: 0.999,
  minCurvature: 0.05,
  labelStepMs: 1_000,
  maxPending: 120,
  maxAbsWeight: 15,
  initialTrust: 0.2,
  trustShare: 0.02,
};

/** Serialisable learned state, so a device keeps what it learned about its network. */
export interface LearnedModel {
  version: 2;
  bias: number;
  weights: Record<WeightName, number>;
  /** Posterior covariance over [bias, ...weights in WEIGHT_NAMES order]. */
  covariance: number[][];
  /** Trust in the learned model versus the hand-set prior, in [0, 1]. */
  trust: number;
  updates: number;
  positives: number;
}

type Params = { bias: number; weights: Record<WeightName, number> };

interface Pending {
  t: number;
  x: Record<WeightName, number>;
  /** Learned model's logit when the forecast was made, to score it fairly later. */
  zLearned: number;
}

const logistic = (z: number): number => 1 / (1 + Math.exp(-z));
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Self-supervised, Bayesian online forecaster. It starts as the hand-weighted
 * HeuristicPredictor (the prior) and then learns from its own track record: every forecast is
 * remembered, and once its horizon has passed the monitor's own samples say whether a
 * degradation actually started in that window. That outcome is the label, so no dataset, server
 * or user feedback is needed, and nothing leaves the device.
 *
 * Learning is Bayesian logistic regression updated one outcome at a time with a Laplace
 * (extended-Kalman-filter) step: a Gaussian posterior over the weights, whose mean starts at the
 * hand-set weights and whose covariance says how sure the model is. Each update is a Newton step
 * scaled by that covariance, so it converges in tens of outcomes rather than thousands, and a
 * small forgetting factor lets it follow a network that changes.
 *
 * It stays explainable: the same features and per-feature contributions, only re-weighted for
 * the network it is running on. And it is prequential by construction: a forecast is made
 * before its outcome is known, and labels use only samples at or before the current time.
 */
export class AdaptivePredictor extends HeuristicPredictor {
  override readonly name: string = 'adaptive-bayes-v2';
  readonly learning: LearningConfig;
  /** The hand-set starting point. */
  readonly prior: Params;
  /** Posterior mean of the learned model. */
  private learned: Params;
  private covariance: number[][];
  private trust: number;
  private pending: Pending[] = [];
  private updates = 0;
  private positives = 0;
  private enabled = true;

  constructor(config: Partial<HeuristicConfig> = {}, learning: Partial<LearningConfig> = {}) {
    super(config);
    this.learning = { ...DEFAULT_LEARNING_CONFIG, ...learning };
    this.prior = { bias: this.config.bias, weights: { ...this.config.weights } };
    this.learned = { bias: this.prior.bias, weights: { ...this.prior.weights } };
    this.covariance = this.priorCovariance();
    this.trust = this.learning.initialTrust;
    this.blend();
  }

  /** Whether learning is on. Off: it forecasts exactly like the hand-set HeuristicPredictor. */
  get learningEnabled(): boolean {
    return this.enabled;
  }

  /** Turning learning off keeps what was learned (for when it is turned back on) but ignores it. */
  setLearningEnabled(on: boolean): void {
    this.enabled = on;
    this.pending = [];
    this.blend();
  }

  override predict(samples: readonly Sample[], now: number): Prediction {
    if (!this.enabled) return super.predict(samples, now);
    const last = this.pending[this.pending.length - 1];
    if (last && now < last.t) this.pending = []; // time went backwards (reset): start over
    this.learnFrom(samples, now);

    const features = computeFeatures(samples, now, this.config.features);
    const prediction = this.predictFromFeatures(features);
    if (prediction.status !== 'OK') return prediction;

    const newest = this.pending[this.pending.length - 1];
    const due = !newest || now - newest.t >= this.learning.labelStepMs;
    // Forecasts made while already degraded are not learned from (nor scored): "will it start
    // degrading?" has no meaning then.
    if (due && !isDegradedAt(samples, now, this.eventDefinition())) {
      const x = normaliseFeatures(features, this.config);
      this.pending.push({ t: now, x, zLearned: logit(this.learned, x) });
      if (this.pending.length > this.learning.maxPending) this.pending.shift();
    }
    return { ...prediction, learning: this.status() };
  }

  /** Learning progress, for the UI and tests. */
  status(): LearningStatus {
    let sq = (this.config.bias - this.prior.bias) ** 2;
    for (const k of WEIGHT_NAMES) sq += (this.config.weights[k] - this.prior.weights[k]) ** 2;
    return {
      updates: this.updates,
      positives: this.positives,
      drift: Math.sqrt(sq),
      trust: this.trust,
    };
  }

  exportModel(): LearnedModel {
    return {
      version: 2,
      bias: this.learned.bias,
      weights: { ...this.learned.weights },
      covariance: this.covariance.map((row) => [...row]),
      trust: this.trust,
      updates: this.updates,
      positives: this.positives,
    };
  }

  /** Restores a saved model. Returns false (and changes nothing) if it is not a valid one. */
  importModel(model: unknown): boolean {
    if (!isLearnedModel(model)) return false;
    const bound = this.learning.maxAbsWeight;
    this.learned.bias = clamp(model.bias, -bound, bound);
    for (const k of WEIGHT_NAMES) this.learned.weights[k] = clamp(model.weights[k], -bound, bound);
    this.covariance = model.covariance.map((row) => [...row]);
    this.trust = model.trust;
    this.blend();
    this.updates = model.updates;
    this.positives = model.positives;
    this.pending = [];
    return true;
  }

  /** Forgets everything learned and returns to the hand-set prior. */
  resetLearning(): void {
    this.learned = { bias: this.prior.bias, weights: { ...this.prior.weights } };
    this.covariance = this.priorCovariance();
    this.trust = this.learning.initialTrust;
    this.blend();
    this.updates = 0;
    this.positives = 0;
    this.pending = [];
  }

  private priorCovariance(): number[][] {
    const d = WEIGHT_NAMES.length + 1;
    return Array.from({ length: d }, (_, i) =>
      Array.from({ length: d }, (_, j) =>
        i !== j ? 0 : i === 0 ? this.learning.biasPriorVariance : this.learning.priorVariance,
      ),
    );
  }

  private eventDefinition(): EventDefinition {
    // Keep "degraded" in step with the latency threshold the user configured.
    return { ...DEFAULT_EVENT_DEFINITION, latencyThresholdMs: this.config.degradedLatencyMs };
  }

  private learnFrom(samples: readonly Sample[], now: number): void {
    const horizonMs = this.config.horizonS * 1000;
    const step = this.learning.labelStepMs;
    const def = this.eventDefinition();
    const oldest = samples[0]?.t ?? Infinity;
    while (this.pending.length > 0 && this.pending[0]!.t + horizonMs <= now) {
      const item = this.pending.shift()!;
      // The history no longer covers this forecast's horizon (ring buffer wrapped): skip it.
      if (oldest > item.t) continue;
      let degraded = false;
      for (let g = item.t + step; g <= item.t + horizonMs && !degraded; g += step) {
        degraded = isDegradedAt(samples, g, def);
      }
      const y = degraded ? 1 : 0;
      this.updateTrust(item, y);
      this.update(item.x, y);
    }
    this.blend();
  }

  /**
   * The forecast uses weights pooled in logit space: trust * learned + (1 - trust) * prior. The
   * result is still one logistic model, so every contribution is still weight * feature.
   */
  private blend(): void {
    const a = this.enabled ? this.trust : 0;
    // Written as prior + a * (learned - prior) so an untrained model is exactly the prior.
    this.config.bias = this.prior.bias + a * (this.learned.bias - this.prior.bias);
    for (const k of WEIGHT_NAMES) {
      const prior = this.prior.weights[k];
      this.config.weights[k] = prior + a * (this.learned.weights[k] - prior);
    }
  }

  /**
   * Bayesian update of trust from how well each model predicted this outcome (its likelihood),
   * then a fixed share back towards the other ("tracking the best expert"). Trust only grows
   * while the learned model is actually beating the hand-set prior.
   */
  private updateTrust(item: Pending, y: 0 | 1): void {
    const likelihood = (z: number) => {
      const p = clamp(logistic(z), 1e-4, 1 - 1e-4);
      return y === 1 ? p : 1 - p;
    };
    // Forecasts one step apart share almost all of their horizon, so their outcomes are far
    // from independent: each counts as step / horizon of a piece of evidence (a tempered update).
    const eta = Math.min(1, this.learning.labelStepMs / (this.config.horizonS * 1000));
    const learned = this.trust * likelihood(item.zLearned) ** eta;
    const prior = (1 - this.trust) * likelihood(logit(this.prior, item.x)) ** eta;
    const posterior = learned / (learned + prior);
    const share = this.learning.trustShare;
    this.trust = (1 - share) * posterior + share * (1 - posterior);
  }

  /** One Laplace / extended-Kalman-filter step of Bayesian logistic regression. */
  private update(features: Record<WeightName, number>, y: 0 | 1): void {
    const x = [1, ...WEIGHT_NAMES.map((k) => features[k])];
    const mean = [this.learned.bias, ...WEIGHT_NAMES.map((k) => this.learned.weights[k])];
    const d = x.length;
    const S = this.covariance;

    // Forgetting: inflate the covariance so old evidence slowly counts for less.
    const inflate = 1 / this.learning.forgetting;
    for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) S[i]![j]! *= inflate;

    const p = logistic(mean.reduce((s, m, i) => s + m * x[i]!, 0));
    const curvature = Math.max(p * (1 - p), this.learning.minCurvature);
    const Sx = S.map((row) => row.reduce((s, v, j) => s + v * x[j]!, 0));
    const xSx = Sx.reduce((s, v, i) => s + v * x[i]!, 0);
    const k = curvature / (1 + curvature * xSx);
    // Sherman-Morrison: S' = S - k (Sx)(Sx)^T, the posterior covariance after this outcome.
    for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) S[i]![j]! -= k * Sx[i]! * Sx[j]!;
    // Newton step on the log-likelihood, scaled by the updated covariance: m' = m + S' x (y - p).
    const residual = y - p;
    const bound = this.learning.maxAbsWeight;
    const next = mean.map((m, i) => {
      const step = S[i]!.reduce((s, v, j) => s + v * x[j]!, 0) * residual;
      return clamp(m + step, -bound, bound);
    });

    this.learned.bias = next[0]!;
    WEIGHT_NAMES.forEach((name, i) => (this.learned.weights[name] = next[i + 1]!));
    this.updates++;
    if (y === 1) this.positives++;
  }
}

function logit(params: Params, x: Record<WeightName, number>): number {
  let z = params.bias;
  for (const k of WEIGHT_NAMES) z += params.weights[k] * x[k];
  return z;
}

function isLearnedModel(v: unknown): v is LearnedModel {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Partial<LearnedModel>;
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  const count = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;
  const d = WEIGHT_NAMES.length + 1;
  return (
    m.version === 2 &&
    finite(m.bias) &&
    typeof m.weights === 'object' &&
    m.weights !== null &&
    WEIGHT_NAMES.every((k) => finite(m.weights![k])) &&
    Array.isArray(m.covariance) &&
    m.covariance.length === d &&
    m.covariance.every((row) => Array.isArray(row) && row.length === d && row.every(finite)) &&
    m.covariance.every((row, i) => row[i]! > 0) &&
    finite(m.trust) &&
    m.trust >= 0 &&
    m.trust <= 1 &&
    count(m.updates) &&
    count(m.positives) &&
    m.positives! <= m.updates!
  );
}
