import type { Prediction, Sample } from '../types.js';

/**
 * Pluggable forecaster interface. The shipped implementation is a statistical heuristic
 * (HeuristicPredictor), not a machine-learning model.
 */
export interface Predictor {
  readonly name: string;
  /** Forecast for the horizon after `now`, using only samples with t <= now. */
  predict(samples: readonly Sample[], now: number): Prediction;
}
