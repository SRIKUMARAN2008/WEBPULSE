import type { Predictor } from '../prediction/predictor.js';
import type { Sample } from '../types.js';
import { DEFAULT_EVENT_DEFINITION, detectEvents, type EventDefinition } from './events.js';

export interface EvaluationOptions {
  horizonMs: number;
  /** A prediction counts as a warning when risk >= this. */
  riskThreshold: number;
  /** Spacing of evaluation times (ms). */
  stepMs: number;
  event: EventDefinition;
}

export const DEFAULT_EVALUATION_OPTIONS: EvaluationOptions = {
  horizonMs: 15_000,
  riskThreshold: 0.6,
  stepMs: 1_000,
  event: DEFAULT_EVENT_DEFINITION,
};

export interface PredictionRecord {
  t: number;
  /** null when the predictor reported insufficient evidence. */
  risk: number | null;
}

export interface PredictionMetrics {
  /** Predictions that were labelled (made while not degraded, with a full horizon of future data). */
  labelled: number;
  /** Predictions skipped because of insufficient evidence. */
  insufficient: number;
  /** Predictions skipped because the network was already degraded. */
  duringEvent: number;
  /** Predictions skipped because their horizon runs past the end of the data. */
  censored: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
  trueNegatives: number;
  /** null (shown as N/A) when the denominator is zero. */
  precision: number | null;
  recall: number | null;
  f1: number | null;
  falseAlarmRate: number | null;
  events: number;
  /** Events with no warning in the horizon before they started. */
  missedEvents: number;
  /** Mean of (event start - first warning in the horizon before it), over warned events (ms). */
  meanLeadTimeMs: number | null;
  /**
   * Mean squared error of risk against the outcome (0 or 1) over labelled predictions: lower is
   * better, 0 is perfect. Scores the risk value itself, not just which side of the threshold it is.
   */
  brierScore: number | null;
  /** Mean negative log-likelihood of the outcomes (risk clipped to [0.001, 0.999]); lower is better. */
  logLoss: number | null;
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);

/**
 * Scores forecasts against observed events. A prediction at t (while not degraded) is positive
 * when risk >= threshold and correct when an event starts in (t, t + horizon].
 */
export function scorePredictions(
  predictions: readonly PredictionRecord[],
  degradedAt: (t: number) => boolean,
  eventStarts: readonly number[],
  lastDataT: number,
  options: EvaluationOptions = DEFAULT_EVALUATION_OPTIONS,
): PredictionMetrics {
  const m = {
    labelled: 0,
    insufficient: 0,
    duringEvent: 0,
    censored: 0,
    truePositives: 0,
    falsePositives: 0,
    falseNegatives: 0,
    trueNegatives: 0,
  };
  const H = options.horizonMs;
  let squaredError = 0;
  let negLogLik = 0;
  for (const p of predictions) {
    if (p.risk === null) {
      m.insufficient++;
      continue;
    }
    if (degradedAt(p.t)) {
      m.duringEvent++;
      continue;
    }
    if (p.t + H > lastDataT) {
      m.censored++;
      continue;
    }
    m.labelled++;
    const positive = p.risk >= options.riskThreshold;
    const actual = eventStarts.some((s) => s > p.t && s <= p.t + H);
    const r = Math.min(0.999, Math.max(0.001, p.risk));
    squaredError += (p.risk - (actual ? 1 : 0)) ** 2;
    negLogLik -= Math.log(actual ? r : 1 - r);
    if (positive && actual) m.truePositives++;
    else if (positive) m.falsePositives++;
    else if (actual) m.falseNegatives++;
    else m.trueNegatives++;
  }

  let missed = 0;
  const leads: number[] = [];
  for (const start of eventStarts) {
    const warning = predictions.find(
      (p) =>
        p.risk !== null &&
        p.risk >= options.riskThreshold &&
        p.t >= start - H &&
        p.t < start &&
        !degradedAt(p.t),
    );
    if (warning) leads.push(start - warning.t);
    else missed++;
  }

  const precision = ratio(m.truePositives, m.truePositives + m.falsePositives);
  const recall = ratio(m.truePositives, m.truePositives + m.falseNegatives);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);

  return {
    ...m,
    precision,
    recall,
    f1,
    falseAlarmRate: ratio(m.falsePositives, m.falsePositives + m.trueNegatives),
    events: eventStarts.length,
    missedEvents: missed,
    meanLeadTimeMs: leads.length === 0 ? null : leads.reduce((s, v) => s + v, 0) / leads.length,
    brierScore: ratio(squaredError, m.labelled),
    logLoss: ratio(negLogLik, m.labelled),
  };
}

/**
 * Replays a recorded sample stream through a predictor in time order and scores it.
 * No leakage: at each time t the predictor receives only samples with timestamp <= t.
 */
export function evaluatePredictor(
  samples: readonly Sample[],
  predictor: Predictor,
  options: EvaluationOptions = DEFAULT_EVALUATION_OPTIONS,
): { metrics: PredictionMetrics; predictions: PredictionRecord[] } {
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  if (sorted.length === 0) {
    return { metrics: scorePredictions([], () => false, [], 0, options), predictions: [] };
  }
  const first = sorted[0]!.t;
  const last = sorted[sorted.length - 1]!.t;
  const times: number[] = [];
  for (let t = first; t <= last; t += options.stepMs) times.push(t);

  const predictions: PredictionRecord[] = [];
  let visible = 0;
  for (const t of times) {
    while (visible < sorted.length && sorted[visible]!.t <= t) visible++;
    const past = sorted.slice(0, visible);
    const p = predictor.predict(past, t);
    predictions.push({ t, risk: p.status === 'OK' ? p.risk : null });
  }

  const { events, degraded } = detectEvents(sorted, times, options.event);
  const degradedByT = new Map(times.map((t, i) => [t, degraded[i]!]));
  const metrics = scorePredictions(
    predictions,
    (t) => degradedByT.get(t) ?? false,
    events.map((e) => e.start),
    last,
    options,
  );
  return { metrics, predictions };
}
