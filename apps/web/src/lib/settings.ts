import { DEFAULT_POLICY_OPTIONS, DEFAULT_THRESHOLDS, HeuristicPredictor } from '@webpulse/core';
import { create } from 'zustand';
import { engine, predictor } from './context';

export interface Settings {
  /** Off = always behave as HEALTHY (a reactive app), for side-by-side comparison. */
  adaptationEnabled: boolean;
  /** Let the forecaster re-weight itself from the outcomes it observes on this device. */
  learnForecast: boolean;
  horizonS: number;
  degradedLatencyMs: number;
  criticalLatencyMs: number;
  degradedRisk: number;
  criticalRisk: number;
  minConfidence: number;
  prefetchRisk: number;
}

export const DEFAULT_SETTINGS: Settings = {
  adaptationEnabled: true,
  learnForecast: true,
  horizonS: 15,
  degradedLatencyMs: DEFAULT_THRESHOLDS.degradedLatencyMs,
  criticalLatencyMs: DEFAULT_THRESHOLDS.criticalLatencyMs,
  degradedRisk: DEFAULT_THRESHOLDS.degradedRisk,
  criticalRisk: DEFAULT_THRESHOLDS.criticalRisk,
  minConfidence: DEFAULT_THRESHOLDS.minConfidence,
  prefetchRisk: DEFAULT_POLICY_OPTIONS.prefetchRisk,
};

const KEY = 'webpulse.settings';

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    return DEFAULT_SETTINGS; // unreadable or blocked storage: defaults
  }
}

/** Pushes settings into the running engine; takes effect on the next evaluation (≤ 1 s). */
function apply(s: Settings): void {
  engine.thresholds = {
    ...engine.thresholds,
    degradedLatencyMs: s.degradedLatencyMs,
    criticalLatencyMs: s.criticalLatencyMs,
    degradedRisk: s.degradedRisk,
    criticalRisk: s.criticalRisk,
    minConfidence: s.minConfidence,
  };
  engine.policyOptions = { ...engine.policyOptions, prefetchRisk: s.prefetchRisk };
  if (predictor.learningEnabled !== s.learnForecast) predictor.setLearningEnabled(s.learnForecast);
  if (engine.predictor instanceof HeuristicPredictor) {
    engine.predictor.config.horizonS = s.horizonS;
    engine.predictor.config.degradedLatencyMs = s.degradedLatencyMs;
  }
}

export const useSettings = create<Settings>(() => load());
apply(useSettings.getState());

export function updateSettings(patch: Partial<Settings>): void {
  const next = { ...useSettings.getState(), ...patch };
  if (next.criticalLatencyMs <= next.degradedLatencyMs) {
    next.criticalLatencyMs = next.degradedLatencyMs + 100;
  }
  if (next.criticalRisk <= next.degradedRisk)
    next.criticalRisk = Math.min(0.99, next.degradedRisk + 0.05);
  useSettings.setState(next, true);
  apply(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Not persisted when storage is blocked; still applies to this session.
  }
}

export function resetSettings(): void {
  updateSettings(DEFAULT_SETTINGS);
}
