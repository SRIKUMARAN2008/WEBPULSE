import type { SimProfile } from '@webpulse/core';
import {
  Activity,
  CirclePlay,
  Gauge,
  Hourglass,
  Play,
  Power,
  RotateCcw,
  ScrollText,
  Shuffle,
  SlidersHorizontal,
  Snail,
  Square,
  Unplug,
  Waves,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { NetworkTimeline, TimelineLegend } from '../components/charts';
import { ForecastHorizon } from '../components/ForecastHorizon';
import { EventList } from '../components/panels';
import {
  Card,
  fmtMs,
  fmtPct,
  ModeBadge,
  PageHeader,
  ProgressBar,
  SimBadge,
  Stat,
} from '../components/ui';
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

const PRESETS: Record<string, { label: string; icon: LucideIcon }> = {
  normal: { label: 'Normal', icon: Activity },
  'increased-latency': { label: 'Increased latency', icon: Hourglass },
  'high-latency': { label: 'High latency', icon: Snail },
  'random-failures': { label: 'Random failures', icon: Shuffle },
  intermittent: { label: 'Intermittent', icon: Waves },
  disconnect: { label: 'Disconnect', icon: Unplug },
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
        className="mt-2"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

/** What each scenario demonstrates, so a demo starts with the right one. */
const SCENARIO_NOTES: Record<string, string> = {
  'degrading-network':
    'Start here: warning signs build up, so the forecast switches to offline-first before the outage.',
  'flaky-commute':
    'Outages start with no warning signs, so no forecast can see them coming; the offline queue keeps every write.',
  recovery: 'Shows the queued backlog draining once the network returns.',
};

function phaseTone(p: SimInfo['scenarios'][number]['phases'][number]): string {
  if (p.from.offline) return 'bg-mode-offline';
  if (p.to || p.from.failureRate > 0) return 'bg-mode-degraded';
  if (p.from.latencyMs > 500) return 'bg-mode-critical';
  return 'bg-mode-healthy';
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

  const header = (
    <PageHeader
      title="Simulation Lab"
      description="Break the network on purpose and watch WebPulse predict, adapt and recover. Faults are injected by the server into this tab's requests only."
      actions={sessionId ? <SimBadge /> : null}
    />
  );

  if (info && !info.enabled) {
    return (
      <>
        {header}
        <Card title="Simulation disabled" icon={Power}>
          <p className="text-sm text-muted">
            Simulation is disabled on this server. Start it with{' '}
            <code>SIMULATION_ENABLED=true</code> to inject faults. You can still test real offline
            behaviour with DevTools → Network → Offline.
          </p>
        </Card>
      </>
    );
  }

  const running = view?.scenario && !view.scenario.done ? view.scenario : null;

  return (
    <>
      {header}
      <div className="stagger grid gap-4 xl:grid-cols-3">
        <Card title="Session" icon={Power}>
          <div
            className={`flex items-center gap-3 rounded-xl border p-3 ${sessionId ? 'border-mode-degraded/35 bg-mode-degraded/[0.07]' : 'border-line bg-bg/40'}`}
          >
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${sessionId ? 'animate-pulse-dot bg-mode-degraded text-mode-degraded' : 'bg-faint'}`}
              aria-hidden
            />
            <div className="min-w-0 text-sm">
              <div className="font-medium">
                {sessionId ? 'Simulating this tab' : 'Not simulating'}
              </div>
              <div className="text-xs text-muted">
                {!sessionId
                  ? 'Other tabs and devices are never affected.'
                  : running
                    ? `scenario: ${running.name} · ${running.phaseName}`
                    : `preset: ${view?.presetName ?? 'custom'}`}
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {sessionId ? (
              <>
                <button className="btn" onClick={() => act(resetSim)}>
                  <RotateCcw className="h-4 w-4" aria-hidden />
                  Reset to normal
                </button>
                <button className="btn btn-danger" onClick={() => act(stopSimSession)}>
                  <Square className="h-3.5 w-3.5" aria-hidden />
                  Stop simulating
                </button>
              </>
            ) : (
              <button
                className="btn btn-primary w-full"
                onClick={() => act(() => startSimSession(seed))}
              >
                <CirclePlay className="h-4 w-4" aria-hidden />
                Simulate this tab
              </button>
            )}
          </div>
          {view && (
            <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-line pt-4 text-sm">
              <Stat
                label="Injected latency"
                value={fmtMs(view.profile.latencyMs)}
                hint={`± ${fmtMs(view.profile.jitterMs)}`}
              />
              <Stat
                label="503 / hang"
                value={`${fmtPct(view.profile.failureRate)} / ${fmtPct(view.profile.timeoutRate)}`}
              />
              <Stat
                label="Connection"
                value={view.profile.offline ? 'dropped' : 'up'}
                tone={view.profile.offline ? 'text-mode-offline' : 'text-mode-healthy'}
              />
              <Stat
                label="Requests"
                value={view.stats.requests}
                hint={`${view.stats.failures} 503 · ${view.stats.timeouts} hung · ${view.stats.disconnects} dropped`}
              />
            </dl>
          )}
          {error && (
            <p
              className="mt-3 rounded-lg border border-mode-critical/30 bg-mode-critical/10 px-3 py-2 text-sm text-mode-critical"
              role="alert"
            >
              {error}
            </p>
          )}
        </Card>

        <Card title="Presets" icon={Gauge}>
          <div className="grid grid-cols-2 gap-2">
            {Object.keys(info?.presets ?? {}).map((name) => {
              const preset = PRESETS[name];
              const Icon = preset?.icon ?? SlidersHorizontal;
              const active = view?.presetName === name;
              return (
                <button
                  key={name}
                  className={`btn h-auto flex-col items-start gap-2 py-2.5 text-left ${active ? 'btn-primary' : ''}`}
                  disabled={!sessionId}
                  aria-pressed={active}
                  onClick={() => act(() => applyPreset(name))}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                  {preset?.label ?? name}
                </button>
              );
            })}
          </div>
          {!sessionId && (
            <p className="mt-2 text-xs text-faint">Start simulating this tab to use presets.</p>
          )}
          <div className="mt-5 space-y-4 border-t border-line pt-4">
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
            <label className="flex items-center gap-2.5 text-sm">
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

        <Card title="Scripted scenarios" icon={Workflow}>
          <label className="flex items-center gap-3 text-sm text-muted">
            Seed
            <input
              type="number"
              className="num w-28"
              min={0}
              value={seed}
              onChange={(e) => setSeed(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            />
          </label>
          <ul className="mt-4 space-y-3">
            {info?.scenarios.map((s) => {
              const total = s.phases.reduce((a, p) => a + p.durationMs, 0);
              const isRunning = running?.name === s.name;
              return (
                <li
                  key={s.name}
                  className={`rounded-xl border p-3.5 transition-colors ${isRunning ? 'border-accent/50 bg-accent/[0.05]' : 'border-line bg-bg/40'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{s.name}</span>
                    <button
                      className="btn btn-sm"
                      aria-label={`${isRunning ? 'Restart' : 'Run'} ${s.name}`}
                      onClick={() =>
                        act(async () => {
                          // One click from a cold start: open this tab's session first if needed.
                          if (!useApp.getState().simSessionId) await startSimSession(seed);
                          return runScenario(s.name, seed);
                        })
                      }
                    >
                      <Play className="h-3 w-3" aria-hidden />
                      {isRunning ? 'Restart' : 'Run'}
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-muted">{s.description}</p>
                  {SCENARIO_NOTES[s.name] && (
                    <p className="mt-1.5 text-xs text-ink">{SCENARIO_NOTES[s.name]}</p>
                  )}
                  <div className="relative mt-3 flex h-1.5 gap-0.5" aria-hidden>
                    {s.phases.map((p, i) => (
                      <span
                        key={i}
                        title={`${p.name} ${p.durationMs / 1000}s`}
                        style={{ width: `${(p.durationMs / total) * 100}%` }}
                        className={`rounded-full ${phaseTone(p)}`}
                      />
                    ))}
                    {isRunning && running && (
                      <span
                        className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-ink transition-[left] duration-1000 ease-linear"
                        style={{
                          left: `${Math.min(100, (running.elapsedMs / running.durationMs) * 100)}%`,
                        }}
                      />
                    )}
                  </div>
                  <p className="mt-2 text-[11px] text-faint">
                    {s.phases.map((p) => `${p.name} ${p.durationMs / 1000}s`).join(' → ')}
                  </p>
                </li>
              );
            })}
          </ul>
          {running && (
            <div className="mt-4 space-y-2 text-sm" role="status">
              <p>
                Running <b>{running.name}</b>: phase <b>{running.phaseName}</b>,{' '}
                <span className="num">
                  {Math.round(running.elapsedMs / 1000)} / {running.durationMs / 1000} s
                </span>
              </p>
              <ProgressBar value={running.elapsedMs / running.durationMs} />
            </div>
          )}
        </Card>

        <Card
          title="What WebPulse sees"
          icon={Activity}
          className="xl:col-span-2"
          aside={evaluation ? <ModeBadge mode={evaluation.mode} /> : null}
        >
          {evaluation && (
            <div className="mb-5 border-b border-line pb-5">
              <ForecastHorizon evaluation={evaluation} history={history} height={170} />
            </div>
          )}
          <NetworkTimeline points={history} />
          <TimelineLegend />
        </Card>

        <Card title="Predictions & adaptations" icon={ScrollText}>
          <EventList
            limit={60}
            kinds={['transition', 'adaptation', 'prefetch', 'sync', 'warning']}
          />
        </Card>
      </div>
    </>
  );
}
