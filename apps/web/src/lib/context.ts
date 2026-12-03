import {
  AdaptivePredictor,
  NetworkEngine,
  type AdaptationPolicy,
  type LearnedModel,
} from '@webpulse/core';
import { logEvent, useApp } from '../stores/app';
import { Transport } from './transport';

const MODEL_KEY = 'webpulse.forecastModel';

/** The self-learning forecaster. What it learns about this device's network survives reloads. */
export const predictor = new AdaptivePredictor();
try {
  const saved = localStorage.getItem(MODEL_KEY);
  if (saved) predictor.importModel(JSON.parse(saved));
} catch {
  // Unreadable or blocked storage: start from the hand-set prior.
}

/**
 * Shared singletons with no timers of their own: the prediction engine, the transport and the
 * values the transport needs (token, simulation session, current policy).
 */
export const engine = new NetworkEngine(Date.now(), { predictor });

/**
 * The real-network model, set aside while a simulation runs. Sim Lab's faults are not this
 * network's behaviour, so whatever the forecaster learns from them is discarded when it ends.
 */
let realNetworkModel: LearnedModel | null = null;

/** Saves the learned model, unless a simulation is running (then nothing real was learned). */
export function saveForecastModel(): void {
  if (useApp.getState().simSessionId) return;
  try {
    localStorage.setItem(MODEL_KEY, JSON.stringify(predictor.exportModel()));
  } catch {
    // Not persisted when storage is blocked; learning still applies to this session.
  }
}

/** Forgets everything the forecaster learned, here and in storage. */
export function resetForecastModel(): void {
  predictor.resetLearning();
  if (useApp.getState().simSessionId) realNetworkModel = predictor.exportModel();
  try {
    localStorage.removeItem(MODEL_KEY);
  } catch {
    // Nothing stored to remove.
  }
}

let token: string | null = null;
let policy: AdaptationPolicy | null = null;

const SIM_KEY = 'webpulse.simSession';

function readSimSession(): string | null {
  try {
    return localStorage.getItem(SIM_KEY);
  } catch {
    return null; // storage blocked (private mode); simulation simply stays off
  }
}

export function setToken(value: string | null): void {
  token = value;
}

export function getToken(): string | null {
  return token;
}

/** Deferral messages already logged in the current mode (see onDeferred below). */
const loggedDeferrals = new Set<string>();

export function setPolicy(value: AdaptationPolicy): void {
  if (policy?.mode !== value.mode) loggedDeferrals.clear();
  policy = value;
}

export function getPolicy(): AdaptationPolicy | null {
  return policy;
}

export function setSimSession(id: string | null): void {
  const wasSimulating = useApp.getState().simSessionId !== null;
  if (id && !wasSimulating) realNetworkModel = predictor.exportModel();
  if (!id && wasSimulating && realNetworkModel) {
    predictor.importModel(realNetworkModel);
    realNetworkModel = null;
  }
  try {
    if (id) localStorage.setItem(SIM_KEY, id);
    else localStorage.removeItem(SIM_KEY);
  } catch {
    // Not persisted when storage is blocked; the session still applies for this page load.
  }
  useApp.setState({ simSessionId: id });
}

useApp.setState({ simSessionId: readSimSession() });
if (useApp.getState().simSessionId) realNetworkModel = predictor.exportModel();

export const transport = new Transport({
  getToken: () => token,
  getSimSession: () => useApp.getState().simSessionId,
  getPolicy: () => policy,
  onSample(sample) {
    engine.record(sample);
    useApp.setState({ lastSample: sample });
  },
  onCompression(record) {
    useApp.setState((s) => ({
      sync: {
        ...s.sync,
        compression: {
          raw: s.sync.compression.raw + record.rawBytes,
          sent: s.sync.compression.sent + record.sentBytes,
          requests: s.sync.compression.requests + 1,
        },
      },
    }));
    logEvent(
      'adaptation',
      `Compressed sync payload ${formatBytes(record.rawBytes)} → ${formatBytes(record.sentBytes)}`,
    );
  },
  onDeferred(path, priority, queued) {
    // Periodic callers (the sync pull) are held back every round: log each path once per mode.
    const key = `${policy?.mode ?? ''}|${priority}|${queued}|${path.split('?')[0]}`;
    if (loggedDeferrals.has(key)) return;
    loggedDeferrals.add(key);
    logEvent(
      'adaptation',
      `${queued ? 'Queued' : 'Deferred'} ${priority} request ${path.split('?')[0]} in ${policy?.mode ?? 'this mode'}`,
    );
  },
  onQueueChange(queue) {
    useApp.setState({ queuedRequests: queue });
  },
  onReleased(released) {
    const paths = [...new Set(released.map((r) => r.path.split('?')[0]))].join(', ');
    logEvent(
      'adaptation',
      `Sent ${released.length} queued request${released.length === 1 ? '' : 's'} now that ${policy?.mode ?? 'the policy'} allows them: ${paths}`,
    );
  },
});

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}
