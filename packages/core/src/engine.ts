import { DEFAULT_POLICY_OPTIONS, policyFor, type PolicyOptions } from './adaptation/policy.js';
import { computeFeatures } from './monitor/features.js';
import { RingBuffer } from './monitor/ring-buffer.js';
import { HeuristicPredictor } from './prediction/heuristic.js';
import type { Predictor } from './prediction/predictor.js';
import { classify, DEFAULT_THRESHOLDS, type ClassifyThresholds } from './state/classify.js';
import {
  DEFAULT_MACHINE_CONFIG,
  initialMachineState,
  step,
  type MachineConfig,
  type MachineState,
  type Transition,
} from './state/machine.js';
import type {
  AdaptationPolicy,
  Features,
  NetworkMode,
  ObservedMode,
  Prediction,
  Sample,
} from './types.js';

export interface EngineOptions {
  historyCapacity?: number;
  predictor?: Predictor;
  thresholds?: Partial<ClassifyThresholds>;
  machine?: Partial<MachineConfig>;
  policy?: Partial<PolicyOptions>;
}

export interface Evaluation {
  t: number;
  features: Features;
  prediction: Prediction;
  observed: ObservedMode;
  reasons: string[];
  mode: NetworkMode;
  policy: AdaptationPolicy;
  transition: Transition | null;
}

/**
 * Measure -> predict -> adapt loop with no I/O. The web app and the headless benchmark both
 * feed it samples and call evaluate() on a timer, so they share identical behaviour.
 */
export class NetworkEngine {
  readonly history: RingBuffer<Sample>;
  readonly predictor: Predictor;
  thresholds: ClassifyThresholds;
  machineConfig: MachineConfig;
  policyOptions: PolicyOptions;
  private machine: MachineState;

  constructor(now: number, options: EngineOptions = {}) {
    this.history = new RingBuffer<Sample>(options.historyCapacity ?? 600);
    this.predictor = options.predictor ?? new HeuristicPredictor();
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...options.thresholds };
    this.machineConfig = { ...DEFAULT_MACHINE_CONFIG, ...options.machine };
    this.policyOptions = { ...DEFAULT_POLICY_OPTIONS, ...options.policy };
    this.machine = initialMachineState(now);
  }

  get mode(): NetworkMode {
    return this.machine.mode;
  }

  record(sample: Sample): void {
    const last = this.history.last();
    if (last && sample.t < last.t) {
      // Keep history sorted: a late-finishing request is clamped to the newest timestamp.
      this.history.push({ ...sample, t: last.t });
    } else {
      this.history.push(sample);
    }
  }

  evaluate(now: number, browserOffline = false): Evaluation {
    const samples = this.history.toArray();
    const features = computeFeatures(samples, now);
    const prediction = this.predictor.predict(samples, now);
    const { mode: observed, reasons } = classify(
      features,
      prediction,
      this.thresholds,
      browserOffline,
    );
    const { state, transition } = step(this.machine, observed, now, this.machineConfig);
    this.machine = state;
    return {
      t: now,
      features,
      prediction,
      observed,
      reasons,
      mode: state.mode,
      policy: policyFor(state.mode, prediction, this.policyOptions),
      transition,
    };
  }

  reset(now: number): void {
    this.history.clear();
    this.machine = initialMachineState(now);
  }
}
