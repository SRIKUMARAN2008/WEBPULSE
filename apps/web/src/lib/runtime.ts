import { policyFor, type AdaptationPolicy, type Evaluation } from '@webpulse/core';
import { logEvent, pushHistory, useApp } from '../stores/app';
import { engine, getPolicy, saveForecastModel, setPolicy, transport } from './context';
import { reloadEntities } from './entities';
import { useSettings } from './settings';
import { warmCaches } from './prefetch';
import { getSimView } from './sim';
import { setCacheStrategy } from './sw-client';
import { initSync, onReconnect, syncTick } from './sync';

const EVALUATE_EVERY_MS = 1000;
const PROBE_CHECK_MS = 250;
const PROBE_TIMEOUT_MS = 4000;
const SAVE_MODEL_EVERY_MS = 30_000;

let started = false;
let probeInFlight = false;

/** Announces mode changes to screen readers through the shell's live region. */
type Announcer = (message: string) => void;
let announce: Announcer = () => undefined;
export function setAnnouncer(fn: Announcer): void {
  announce = fn;
}

function onPolicyChange(prev: AdaptationPolicy | null, next: AdaptationPolicy): void {
  setCacheStrategy(next.cacheStrategy);
  if (next.prefetch && !prev?.prefetch) {
    void warmCaches(`${next.mode.toLowerCase()} mode, forecast risk rising`).catch((err: unknown) =>
      logEvent('warning', `Prefetch failed: ${String(err)}`),
    );
  }
  if (prev && prev.mode !== next.mode) {
    const added = next.notes.filter((n) => !prev.notes.includes(n));
    const removed = prev.notes.filter((n) => !next.notes.includes(n));
    for (const n of added) logEvent('adaptation', n);
    if (next.notes.length === 0 && removed.length > 0) {
      logEvent('adaptation', 'All adaptations off: full functionality restored');
    }
  }
  if (prev?.mode === 'OFFLINE' && next.mode !== 'OFFLINE') onReconnect();
}

function evaluate(): Evaluation {
  const ev = engine.evaluate(Date.now(), !navigator.onLine);
  if (!useSettings.getState().adaptationEnabled) {
    // Comparison mode: keep measuring and predicting, but behave like a reactive app.
    ev.policy = {
      ...policyFor('HEALTHY', null),
      mode: ev.mode,
      notes: ['Adaptation disabled in Settings'],
    };
  }
  const prev = getPolicy();
  setPolicy(ev.policy);
  // Requests queued under a stricter policy go out as soon as this one allows them.
  transport.release();
  const last = useApp.getState().lastSample;
  useApp.setState({ evaluation: ev, policy: ev.policy });
  pushHistory({
    t: ev.t,
    latencyMs: ev.features.ewmaLatencyMs,
    p50LatencyMs: ev.features.p50LatencyMs,
    risk: ev.prediction.status === 'OK' ? ev.prediction.risk : null,
    confidence: ev.prediction.status === 'OK' ? ev.prediction.confidence : null,
    mode: ev.mode,
    failureRate: ev.features.failureRateShort,
    timeoutRate: ev.features.timeoutRateShort,
    simulated: last?.simulated ?? false,
  });
  if (ev.transition) {
    // Escalations name the observed causes (e.g. "forecast risk 72%"); recoveries keep the
    // machine's own reason ("recovery validated over 3 evaluations").
    const worse = ['DEGRADED', 'CRITICAL', 'OFFLINE'].includes(ev.transition.to);
    const why = worse ? ev.reasons.join(', ') : ev.transition.reason;
    const msg = `${ev.transition.from} → ${ev.transition.to}: ${why}`;
    logEvent('transition', msg, ev.t);
    announce(`Network mode ${ev.transition.to.toLowerCase()}. ${ev.transition.reason}.`);
  }
  if (!prev || prev.mode !== ev.policy.mode || prev.prefetch !== ev.policy.prefetch) {
    onPolicyChange(prev, ev.policy);
  }
  return ev;
}

/** Adaptive probing: fills gaps when the app is idle, more often when conditions are worse. */
async function maybeProbe(): Promise<void> {
  if (probeInFlight) return;
  const interval = getPolicy()?.probeIntervalMs ?? 2000;
  const last = engine.history.last();
  if (last && Date.now() - last.t < interval) return;
  probeInFlight = true;
  try {
    await transport.fetch('/api/probe', {
      priority: 'critical',
      essential: true,
      auth: false,
      kind: 'probe',
      timeoutMs: PROBE_TIMEOUT_MS,
    });
  } catch {
    // The failure itself is the measurement; the transport has already recorded it.
  } finally {
    probeInFlight = false;
  }
}

export async function startRuntime(): Promise<void> {
  if (started) return;
  started = true;
  await initSync();
  await reloadEntities();

  // Drop a simulation session the server has forgotten (for example after a restart).
  getSimView().catch(() => undefined);

  window.addEventListener('online', () => {
    useApp.setState({ browserOnline: true });
    logEvent('info', 'Browser reports network available; validating with probes');
    void maybeProbe();
  });
  window.addEventListener('offline', () => {
    useApp.setState({ browserOnline: false });
    logEvent('warning', 'Browser reports no network');
    evaluate();
  });

  evaluate();
  void maybeProbe();
  setInterval(evaluate, EVALUATE_EVERY_MS);
  setInterval(() => void maybeProbe(), PROBE_CHECK_MS);
  setInterval(() => {
    syncTick().catch((err: unknown) => logEvent('warning', `Sync error: ${String(err)}`));
  }, 500);
  setInterval(saveForecastModel, SAVE_MODEL_EVERY_MS);
  window.addEventListener('pagehide', saveForecastModel);
}
