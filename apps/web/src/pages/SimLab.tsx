import type { SimProfile } from '@webpulse/core';
import { useCallback, useEffect, useState } from 'react';
import { NetworkTimeline, TimelineLegend } from '../components/charts';
import { EventList } from '../components/panels';
import { Card, fmtMs, fmtPct, ModeBadge, SimBadge, Stat } from '../components/ui';
import {
  applyPreset,
  applyProfile,
  getSimInfo,
  getSimView,
  resetSim,
  runScenario,
  startSimSession,
  stopSimSession,
  type SimInfo,
  type SimView,
} from '../lib/sim';
import { useApp } from '../stores/app';

const PRESET_LABEL: Record<string, string> = {
  normal: 'Normal',
  'increased-latency': 'Increased latency',
  'high-latency': 'High latency',
  'random-failures': 'Random failures',
  intermittent: 'Intermittent',
  disconnect: 'Disconnect',
};

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="flex justify-between text-muted">
        {props.label}
        <span className="num text-ink">{props.format(props.value)}</span>
      </span>
      <input
        type="range"
        className="mt-1 w-full border-0 bg-transparent p-0 accent-[var(--color-accent)]"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

export default function SimLab() {
  const sessionId = useApp((s) => s.simSessionId);
  const evaluation = useApp((s) => s.evaluation);
  const history = useApp((s) => s.history);
  const [info, setInfo] = useState<SimInfo | null>(null);
  const [view, setView] = useState<SimView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [custom, setCustom] = useState<SimProfile>({
    latencyMs: 300,
    jitterMs: 100,
    failureRate: 0,
    timeoutRate: 0,
    offline: false,
  });
  const [seed, setSeed] = useState(42);

  const act = useCallback(async (fn: () => Promise<SimView | void>) => {
    setError(null);
    try {
      const v = await fn();
      if (v) setView(v);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    getSimInfo().then(setInfo, (err: unknown) =>
      setError(`Simulation Lab unreachable: ${String(err)}`),
    );
  }, []);

  // Live view of the injected conditions; control calls bypass simulation, so this keeps working.
  useEffect(() => {
    if (!sessionId) {
      setView(null);
      return;
    }
    let stop = false;
    const poll = () =>
      getSimView().then(
        (v) => !stop && setView(v),
        () => undefined,
      );
    void poll();
    const id = setInterval(poll, 1000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [sessionId]);

  if (info && !info.enabled) {
    return (
      <Card title="Simulation Lab">
        <p className="text-sm text-muted">
          Simulation is disabled on this server. Start it with{' '}
          <code className="num">SIMULATION_ENABLED=true</code> to inject faults. You can still test
          real offline behaviour with DevTools → Network → Offline.
        </p>
      </Card>
    );
  }

  const running = view?.scenario && !view.scenario.done ? view.scenario : null;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Session" aside={sessionId ? <SimBadge /> : null}>
        <p className="text-sm text-muted">
          The server injects real faults (latency, HTTP 503s, hangs, dropped connections) into this
          tab's requests only. Other tabs and devices are unaffected.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {sessionId ? (
            <>
              <button className="btn" onClick={() => act(resetSim)}>
                Reset to normal
              </button>
              <button className="btn" onClick={() => act(stopSimSession)}>
                Stop simulating
              </button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={() => act(() => startSimSession(seed))}>
              Simulate this tab
            </button>
          )}
        </div>
        {view && (
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <Stat
              label="Injected latency"
              value={fmtMs(view.profile.latencyMs)}
              hint={`± ${fmtMs(view.profile.jitterMs)}`}
            />
            <Stat
              label="503 / hang"
              value={`${fmtPct(view.profile.failureRate)} / ${fmtPct(view.profile.timeoutRate)}`}
            />
            <Stat label="Connection" value={view.profile.offline ? 'dropped' : 'up'} />
            <Stat
              label="Requests"
              value={view.stats.requests}
              hint={`${view.stats.failures} 503 · ${view.stats.timeouts} hung · ${view.stats.disconnects} dropped`}
            />
          </dl>
        )}
        {error && (
          <p className="mt-3 text-sm text-mode-critical" role="alert">
            {error}
          </p>
        )}
      </Card>

      <Card title="Presets">
        <div className="grid grid-cols-2 gap-2">
          {Object.keys(info?.presets ?? {}).map((name) => (
            <button
              key={name}
              className={`btn ${view?.presetName === name ? 'btn-primary' : ''}`}
              disabled={!sessionId}
              aria-pressed={view?.presetName === name}
              onClick={() => act(() => applyPreset(name))}
            >
              {PRESET_LABEL[name] ?? name}
            </button>
          ))}
        </div>
        {!sessionId && (
          <p className="mt-2 text-xs text-faint">Start simulating this tab to use presets.</p>
        )}
        <div className="mt-4 space-y-3 border-t border-line pt-3">
          <div className="card-title">Custom</div>
          <Slider
            label="Latency"
            value={custom.latencyMs}
            min={0}
            max={5000}
            step={50}
            format={fmtMs}
            onChange={(v) => setCustom({ ...custom, latencyMs: v })}
          />
          <Slider
            label="Jitter"
            value={custom.jitterMs}
            min={0}
            max={2000}
            step={25}
            format={fmtMs}
            onChange={(v) => setCustom({ ...custom, jitterMs: v })}
          />
          <Slider
            label="Failure probability (503)"
            value={custom.failureRate}
            min={0}
            max={1}
            step={0.05}
            format={fmtPct}
            onChange={(v) => setCustom({ ...custom, failureRate: v })}
          />
          <Slider
            label="Timeout probability"
            value={custom.timeoutRate}
            min={0}
            max={1}
            step={0.05}
            format={fmtPct}
            onChange={(v) => setCustom({ ...custom, timeoutRate: v })}
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={custom.offline}
              onChange={(e) => setCustom({ ...custom, offline: e.target.checked })}
            />
            Drop all connections
          </label>
          <button
            className="btn w-full"
            disabled={!sessionId}
            onClick={() => act(() => applyProfile(custom))}
          >
            Apply custom conditions
          </button>
        </div>
      </Card>

      <Card title="Scripted scenarios">
        <label className="flex items-center gap-2 text-sm text-muted">
          Seed
          <input
            type="number"
            className="num w-28"
            min={0}
            value={seed}
            onChange={(e) => setSeed(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
          />
        </label>
        <ul className="mt-3 space-y-3">
          {info?.scenarios.map((s) => {
            const total = s.phases.reduce((a, p) => a + p.durationMs, 0);
            return (
              <li key={s.name} className="rounded-md border border-line p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{s.name}</span>
                  <button
                    className="btn btn-sm"
                    disabled={!sessionId}
                    onClick={() => act(() => runScenario(s.name, seed))}
                  >
                    Run
                  </button>
                </div>
                <p className="mt-1 text-xs text-muted">{s.description}</p>
                <div className="mt-2 flex h-2 overflow-hidden rounded" aria-hidden>
                  {s.phases.map((p, i) => (
                    <span
                      key={i}
                      title={`${p.name} ${p.durationMs / 1000}s`}
                      style={{ width: `${(p.durationMs / total) * 100}%` }}
                      className={
                        p.from.offline
                          ? 'bg-mode-offline'
                          : p.to || p.from.failureRate > 0
                            ? 'bg-mode-degraded'
                            : p.from.latencyMs > 500
                              ? 'bg-mode-critical'
                              : 'bg-mode-healthy'
                      }
                    />
                  ))}
                </div>
                <p className="mt-1 text-xs text-faint">
                  {s.phases.map((p) => `${p.name} ${p.durationMs / 1000}s`).join(' → ')}
                </p>
              </li>
            );
          })}
        </ul>
        {running && (
          <div className="mt-3 text-sm" role="status">
            Running <b>{running.name}</b>: phase <b>{running.phaseName}</b>,{' '}
            {Math.round(running.elapsedMs / 1000)} / {running.durationMs / 1000} s
            <div className="mt-1 h-1.5 rounded bg-line">
              <div
                className="h-1.5 rounded bg-accent"
                style={{
                  width: `${Math.min(100, (running.elapsedMs / running.durationMs) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}
      </Card>

      <Card
        title="What WebPulse sees"
        className="lg:col-span-2"
        aside={evaluation ? <ModeBadge mode={evaluation.mode} /> : null}
      >
        <NetworkTimeline points={history} />
        <TimelineLegend />
      </Card>

      <Card title="Predictions & adaptations">
        <EventList limit={60} kinds={['transition', 'adaptation', 'prefetch', 'sync', 'warning']} />
      </Card>
    </div>
  );
}
