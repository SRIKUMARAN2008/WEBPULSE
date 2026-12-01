import {
  createFetchRequester,
  runBenchmark,
  SCENARIOS,
  scenarioDuration,
  summariseRuns,
  type BenchmarkProgress,
  type BenchmarkResult,
  type ScenarioName,
} from '@webpulse/core';
import { useEffect, useRef, useState } from 'react';
import { Card, fmtPct, ModeBadge } from '../components/ui';
import { getSimInfo } from '../lib/sim';
import { logEvent } from '../stores/app';

const KEY = 'webpulse.lastBenchmark';
const secs = (ms: number | null) => (ms === null ? 'N/A' : `${(ms / 1000).toFixed(1)} s`);
const na = (v: number | null, f: (x: number) => string) => (v === null ? 'N/A' : f(v));

function loadLast(): BenchmarkResult | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as BenchmarkResult) : null;
  } catch {
    return null;
  }
}

function Row({
  label,
  base,
  wp,
  better,
}: {
  label: string;
  base: string;
  wp: string;
  better?: boolean;
}) {
  return (
    <tr>
      <td className="py-1.5 pr-3 text-muted">{label}</td>
      <td className="num py-1.5 pr-3">{base}</td>
      <td className={`num py-1.5 ${better ? 'font-semibold text-mode-healthy' : ''}`}>{wp}</td>
    </tr>
  );
}

function Results({ r }: { r: BenchmarkResult }) {
  const b = r.baseline;
  const w = r.webpulse;
  const s = summariseRuns([r]);
  const p = s.prediction;
  const mism = (c: typeof b) => c.integrity.missing + c.integrity.wrongFields + c.integrity.extra;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={`Results · ${r.scenario} · seed ${r.seed}`}>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="py-1 pr-3 font-medium">Metric</th>
              <th className="py-1 pr-3 font-medium">Reactive baseline</th>
              <th className="py-1 font-medium">WebPulse</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            <Row
              label="Intended writes"
              base={String(b.intendedWrites)}
              wp={String(w.intendedWrites)}
            />
            <Row
              label="Acknowledged"
              base={String(b.acked)}
              wp={String(w.acked)}
              better={w.acked > b.acked}
            />
            <Row label="Lost" base={String(b.lost)} wp={String(w.lost)} better={w.lost < b.lost} />
            <Row label="Duplicated" base={String(b.duplicates)} wp={String(w.duplicates)} />
            <Row
              label="Final-state mismatches"
              base={String(mism(b))}
              wp={String(mism(w))}
              better={mism(w) < mism(b)}
            />
            <Row
              label="Time users waited on the network"
              base={secs(b.blockedMs)}
              wp={secs(w.blockedMs)}
              better={w.blockedMs < b.blockedMs}
            />
            <Row
              label="Longest single wait"
              base={secs(b.maxBlockedMs)}
              wp={secs(w.maxBlockedMs)}
            />
            <Row label="Backlog drain after reconnect" base="no queue" wp={secs(w.drainMs)} />
            <Row label="HTTP requests" base={String(b.requests)} wp={String(w.requests)} />
          </tbody>
        </table>
      </Card>
      <Card title="Prediction quality (this run)">
        <table className="w-full text-left text-sm">
          <tbody className="divide-y divide-line">
            <tr>
              <td className="py-1.5 pr-3 text-muted">Precision</td>
              <td className="num py-1.5">{na(p.precision, fmtPct)}</td>
              <td className="py-1.5 text-xs text-faint">
                {p.truePositives} TP / {p.truePositives + p.falsePositives} warnings
              </td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3 text-muted">Recall</td>
              <td className="num py-1.5">{na(p.recall, fmtPct)}</td>
              <td className="py-1.5 text-xs text-faint">
                {p.truePositives} / {p.truePositives + p.falseNegatives} predictions before an event
              </td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3 text-muted">F1</td>
              <td className="num py-1.5">{na(p.f1, (x) => x.toFixed(2))}</td>
              <td />
            </tr>
            <tr>
              <td className="py-1.5 pr-3 text-muted">False-alarm rate</td>
              <td className="num py-1.5">{na(p.falseAlarmRate, fmtPct)}</td>
              <td className="py-1.5 text-xs text-faint">
                {p.falsePositives} / {p.falsePositives + p.trueNegatives} quiet periods
              </td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3 text-muted">Events warned</td>
              <td className="num py-1.5">
                {p.events - p.missedEvents} / {p.events}
              </td>
              <td className="py-1.5 text-xs text-faint">
                mean lead {na(p.meanLeadTimeS, (x) => `${x.toFixed(1)} s`)}
              </td>
            </tr>
            <tr>
              <td className="py-1.5 pr-3 text-muted">Offline-first before outage</td>
              <td className="num py-1.5">
                {r.offlineFirstLeadS === null ? 'no' : `${r.offlineFirstLeadS} s ahead`}
              </td>
              <td />
            </tr>
            <tr>
              <td className="py-1.5 pr-3 text-muted">Samples</td>
              <td className="num py-1.5">{r.samples}</td>
              <td className="py-1.5 text-xs text-faint">{p.labelled} labelled predictions</td>
            </tr>
          </tbody>
        </table>
        <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
          {r.modeTimeline.map((m, i) => (
            <span key={i} className="flex items-center gap-1">
              <span className="num text-faint">{(m.t / 1000).toFixed(0)}s</span>
              <ModeBadge mode={m.mode} />
            </span>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function Benchmark() {
  const [scenario, setScenario] = useState<ScenarioName>('degrading-network');
  const [seed, setSeed] = useState(1);
  const [progress, setProgress] = useState<BenchmarkProgress | null>(null);
  const [result, setResult] = useState<BenchmarkResult | null>(loadLast);
  const [error, setError] = useState<string | null>(null);
  const [simEnabled, setSimEnabled] = useState<boolean | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    getSimInfo().then(
      (i) => setSimEnabled(i.enabled),
      () => setSimEnabled(false),
    );
    return () => abort.current?.abort();
  }, []);

  const running = progress !== null && progress.stage !== 'done';
  const start = async () => {
    setError(null);
    setResult(null);
    abort.current = new AbortController();
    try {
      const r = await runBenchmark({
        request: createFetchRequester(''),
        scenario: SCENARIOS[scenario],
        seed,
        signal: abort.current.signal,
        onProgress: setProgress,
      });
      setResult(r);
      try {
        localStorage.setItem(KEY, JSON.stringify(r));
      } catch {
        // Not kept across reloads when storage is blocked.
      }
      logEvent(
        'info',
        `Benchmark ${r.scenario} (seed ${r.seed}): baseline lost ${r.baseline.lost}, WebPulse lost ${r.webpulse.lost}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  const total = scenarioDuration(SCENARIOS[scenario]);
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Run a comparison" className="lg:col-span-2">
          <p className="text-sm text-muted">
            Runs the same seeded scenario and the same scripted workload (one task write every 500
            ms) against a conventional reactive client and against WebPulse, at the same time, each
            with its own workspace and simulation session. Then it checks what actually reached the
            server.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="text-sm text-muted">
              Scenario
              <select
                className="mt-1 block"
                value={scenario}
                disabled={running}
                onChange={(e) => setScenario(e.target.value as ScenarioName)}
              >
                {Object.keys(SCENARIOS).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-muted">
              Seed
              <input
                type="number"
                min={0}
                className="num mt-1 block w-24"
                value={seed}
                disabled={running}
                onChange={(e) => setSeed(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              />
            </label>
            {running ? (
              <button className="btn" onClick={() => abort.current?.abort()}>
                Cancel
              </button>
            ) : (
              <button
                className="btn btn-primary"
                disabled={simEnabled === false}
                onClick={() => void start()}
              >
                Run benchmark (~{Math.round(total / 1000) + 15} s)
              </button>
            )}
          </div>
          {simEnabled === false && (
            <p className="mt-2 text-sm text-mode-degraded">
              Simulation is disabled on this server, so the benchmark can't inject faults.
            </p>
          )}
          {progress && (
            <div className="mt-4 text-sm" role="status">
              <div className="flex flex-wrap gap-x-5 gap-y-1">
                <span>
                  {progress.stage}…{' '}
                  {Math.min(
                    Math.round(progress.elapsedMs / 1000),
                    Math.round(progress.totalMs / 1000),
                  )}{' '}
                  / {Math.round(progress.totalMs / 1000)} s
                </span>
                <span>
                  Baseline: <b className="num">{progress.baseline.acked}</b> saved,{' '}
                  <b className="num text-mode-critical">{progress.baseline.lost}</b> lost
                </span>
                <span>
                  WebPulse: <b className="num">{progress.webpulse.acked}</b> synced,{' '}
                  <b className="num">{progress.webpulse.waiting}</b> queued
                </span>
                <ModeBadge mode={progress.webpulseMode} />
              </div>
              <div className="mt-2 h-1.5 rounded bg-line">
                <div
                  className="h-1.5 rounded bg-accent"
                  style={{
                    width: `${Math.min(100, (progress.elapsedMs / progress.totalMs) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}
          {error && (
            <p className="mt-3 text-sm text-mode-critical" role="alert">
              {error}
            </p>
          )}
        </Card>
        <Card title="Method, in brief">
          <ul className="list-disc space-y-1 pl-4 text-xs text-muted">
            <li>
              Baseline: direct request per action, user waits, no retry. WebPulse: local save,
              queue, prediction and adaptation (same code as this app).
            </li>
            <li>
              Lost = intended − acknowledged. Duplicates = tasks whose server version exceeds the
              intended writes. Integrity = field-by-field diff of the final server state.
            </li>
            <li>
              Prediction is scored from this run's samples, replayed in time order (no future data).
              Zero denominators show N/A.
            </li>
            <li>
              Faults are real (delays, 503s, hangs, dropped sockets) but the scenario is simulated.
              Browser connection limits add some noise; `npm run bench` gives the reference figures.
            </li>
          </ul>
        </Card>
      </div>
      {result && <Results r={result} />}
    </div>
  );
}
