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
import { BookOpen, FlaskRound, Play, Radar, Square, Trophy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Reveal } from '@/components/ui/scroll-reveal';
import { Card, fmtPct, ModeBadge, PageHeader, ProgressBar } from '../components/ui';
import {
  LEAD_TIME_NOTE,
  REFERENCE_PREDICTION,
  REFERENCE_RESULTS,
  REFERENCE_RUN,
} from '../lib/reference-benchmark';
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
  queue,
  wp,
  better,
}: {
  label: string;
  base: string;
  /** Queue-only control column; omitted for results saved before the control existed. */
  queue?: string;
  wp: string;
  better?: boolean;
}) {
  return (
    <tr>
      <td className="text-muted">{label}</td>
      <td className="num">{base}</td>
      {queue !== undefined && <td className="num">{queue}</td>}
      <td className={`num ${better ? 'font-semibold text-mode-healthy' : ''}`}>
        {wp}
        {better && <span className="sr-only"> (better)</span>}
      </td>
    </tr>
  );
}

/** Two horizontal bars on one scale: reactive baseline vs WebPulse. */
function Versus({
  label,
  base,
  wp,
  format,
  lowerIsBetter,
}: {
  label: string;
  base: number;
  wp: number;
  format: (v: number) => string;
  lowerIsBetter?: boolean;
}) {
  const max = Math.max(base, wp, 1);
  const wpWins = lowerIsBetter ? wp < base : wp > base;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <span className="text-muted">{label}</span>
        {wpWins && (
          <span className="chip border-mode-healthy/35 bg-mode-healthy/10 text-mode-healthy">
            WebPulse better
          </span>
        )}
      </div>
      {[
        { who: 'Baseline', v: base, color: 'bg-faint/60' },
        { who: 'WebPulse', v: wp, color: 'bg-accent' },
      ].map((b) => (
        <div
          key={b.who}
          className="mb-1.5 grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-3 text-xs"
        >
          <span className="text-faint">{b.who}</span>
          <span className="h-2 rounded-full bg-line">
            <span
              className={`block h-2 rounded-full ${b.color} transition-[width] duration-700`}
              style={{ width: `${(b.v / max) * 100}%`, minWidth: b.v > 0 ? 4 : 0 }}
            />
          </span>
          <span className="num text-right text-ink">{format(b.v)}</span>
        </div>
      ))}
    </div>
  );
}

function Results({ r }: { r: BenchmarkResult }) {
  const b = r.baseline;
  const q = r.queueOnly;
  const w = r.webpulse;
  const s = summariseRuns([r]);
  /** Value for the queue-only column, or undefined to hide it. */
  const qv = (f: (c: NonNullable<typeof q>) => string) => (q ? f(q) : undefined);
  const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
  const p = s.prediction;
  const mism = (c: typeof b) => c.integrity.missing + c.integrity.wrongFields + c.integrity.extra;
  return (
    <Reveal className="mt-4 grid gap-4 lg:grid-cols-2">
      <Card
        title={`Results · ${r.scenario} · seed ${r.seed}`}
        icon={Trophy}
        className="lg:col-span-2"
      >
        <div className="grid gap-6 md:grid-cols-3">
          <Versus label="Writes acknowledged" base={b.acked} wp={w.acked} format={String} />
          <Versus label="Writes lost" base={b.lost} wp={w.lost} format={String} lowerIsBetter />
          <Versus
            label="Time users waited on the network"
            base={b.blockedMs}
            wp={w.blockedMs}
            format={(v) => secs(v)}
            lowerIsBetter
          />
        </div>
        <div className="scroll-thin mt-6 overflow-x-auto border-t border-line pt-4">
          <table className="data-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Reactive baseline</th>
                {q && <th>Queue only (no prediction)</th>}
                <th>WebPulse</th>
              </tr>
            </thead>
            <tbody>
              <Row
                label="Intended writes"
                queue={qv((c) => String(c.intendedWrites))}
                base={String(b.intendedWrites)}
                wp={String(w.intendedWrites)}
              />
              <Row
                label="Acknowledged"
                queue={qv((c) => String(c.acked))}
                base={String(b.acked)}
                wp={String(w.acked)}
                better={w.acked > b.acked}
              />
              <Row
                label="Lost"
                queue={qv((c) => String(c.lost))}
                base={String(b.lost)}
                wp={String(w.lost)}
                better={w.lost < b.lost}
              />
              <Row
                label="Duplicated"
                queue={qv((c) => String(c.duplicates))}
                base={String(b.duplicates)}
                wp={String(w.duplicates)}
              />
              <Row
                label="Final-state mismatches"
                queue={qv((c) => String(mism(c)))}
                base={String(mism(b))}
                wp={String(mism(w))}
                better={mism(w) < mism(b)}
              />
              <Row
                label="Time users waited on the network"
                queue={qv((c) => secs(c.blockedMs))}
                base={secs(b.blockedMs)}
                wp={secs(w.blockedMs)}
                better={w.blockedMs < b.blockedMs}
              />
              <Row
                label="Longest single wait"
                queue={qv((c) => secs(c.maxBlockedMs))}
                base={secs(b.maxBlockedMs)}
                wp={secs(w.maxBlockedMs)}
              />
              {q && (
                <Row
                  label="Action to server confirmation (mean)"
                  base={secs(b.meanAckDelayMs)}
                  queue={secs(q.meanAckDelayMs)}
                  wp={secs(w.meanAckDelayMs)}
                />
              )}
              <Row
                label="Backlog drain after reconnect"
                base="no queue"
                queue={qv((c) => secs(c.drainMs))}
                wp={secs(w.drainMs)}
              />
              <Row
                label="Write/sync requests"
                base={String(b.requests)}
                queue={qv((c) => String(c.requests))}
                wp={String(w.requests)}
              />
              {q && (
                <>
                  <Row
                    label="Failed write/sync requests"
                    base={String(b.failedRequests)}
                    queue={String(q.failedRequests)}
                    wp={String(w.failedRequests)}
                    better={w.failedRequests < q.failedRequests}
                  />
                  <Row
                    label="Connectivity probes"
                    base="0"
                    queue="0"
                    wp={String(w.probeRequests ?? 0)}
                  />
                  <Row
                    label="Request body bytes sent"
                    base={kb(b.bytesSent)}
                    queue={kb(q.bytesSent)}
                    wp={kb(w.bytesSent)}
                    better={w.bytesSent < q.bytesSent}
                  />
                </>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Prediction quality (this run)" icon={Radar} className="lg:col-span-2">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            [
              'Outages warned',
              p.events === 0 ? 'N/A' : `${p.events - p.missedEvents} / ${p.events}`,
              `mean lead ${na(p.meanLeadTimeS, (x) => `${x.toFixed(1)} s`)}`,
            ],
            [
              'Precision',
              na(p.precision, fmtPct),
              `${p.truePositives} TP / ${p.truePositives + p.falsePositives} warnings`,
            ],
            [
              'False-alarm rate',
              na(p.falseAlarmRate, fmtPct),
              `${p.falsePositives} / ${p.falsePositives + p.trueNegatives} quiet periods`,
            ],
            [
              'Recall, per prediction',
              na(p.recall, fmtPct),
              `${p.truePositives} / ${p.truePositives + p.falseNegatives} forecasts in the horizon before an outage`,
            ],
          ].map(([k, v, hint]) => (
            <div key={k} className="rounded-xl border border-line bg-bg/40 p-3">
              <div className="text-xs text-muted">{k}</div>
              <div className="num mt-1 text-2xl font-light">{v}</div>
              <div className="mt-1 text-[11px] text-faint">{hint}</div>
            </div>
          ))}
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <div className="flex justify-between gap-3 border-b border-line/60 py-1.5">
            <dt className="text-muted">F1 (per prediction)</dt>
            <dd className="num">
              {na(p.f1, (x) => x.toFixed(2))}
              <span className="ml-1.5 text-xs text-faint">{p.labelled} labelled</span>
            </dd>
          </div>
          <div className="flex justify-between gap-3 border-b border-line/60 py-1.5">
            <dt className="text-muted">Offline-first before outage</dt>
            <dd className="num">
              {r.offlineFirstLeadS === null ? 'no' : `${r.offlineFirstLeadS} s ahead`}
            </dd>
          </div>
          <div className="flex justify-between gap-3 border-b border-line/60 py-1.5">
            <dt className="text-muted">Samples</dt>
            <dd className="num">{r.samples}</dd>
          </div>
        </dl>
        <div className="mt-4">
          <div className="eyebrow mb-2">Mode timeline</div>
          <ol className="flex flex-wrap items-center gap-1.5 text-xs">
            {r.modeTimeline.map((m, i) => (
              <li key={i} className="flex items-center gap-1.5">
                {i > 0 && (
                  <span className="text-line-strong" aria-hidden>
                    →
                  </span>
                )}
                <span className="num text-faint">{(m.t / 1000).toFixed(0)}s</span>
                <ModeBadge mode={m.mode} />
              </li>
            ))}
          </ol>
        </div>
      </Card>
    </Reveal>
  );
}

/**
 * What the page shows before anyone has run a comparison in this browser: the committed reference
 * figures, so the page is never empty and a fresh run has something to be compared with.
 */
function ReferenceResults() {
  return (
    <Reveal className="mt-4">
      <Card
        title={`Reference results · ${REFERENCE_RUN.scenario} · ${REFERENCE_RUN.runs} seeds`}
        icon={Trophy}
        aside={<span className="chip">npm run bench</span>}
      >
        <p className="max-w-[70ch] text-sm text-muted">
          Measured by the command-line benchmark on seeds {REFERENCE_RUN.seeds}, pooled. Run one
          above to reproduce it in this browser; your figures will shift a little from run to run.
        </p>
        <div className="scroll-thin mt-4 overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Reactive baseline</th>
                <th>Queue only (no prediction)</th>
                <th>WebPulse</th>
              </tr>
            </thead>
            <tbody>
              {REFERENCE_RESULTS.map((r) => (
                <tr key={r.label}>
                  <td className="text-muted">{r.label}</td>
                  <td className="num">{r.baseline}</td>
                  <td className="num">{r.queue}</td>
                  <td className="num">{r.webpulse}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4 sm:grid-cols-3 lg:grid-cols-5">
          {REFERENCE_PREDICTION.map((m) => (
            <div key={m.label} className="rounded-xl border border-line bg-bg/40 p-3">
              <div className="text-xs text-muted">{m.label}</div>
              <div className="num mt-1 text-xl font-light">{m.value}</div>
              <div className="mt-1 text-[11px] text-faint">{m.from}</div>
            </div>
          ))}
        </div>
        <p className="mt-4 max-w-[80ch] text-xs text-muted">{LEAD_TIME_NOTE}</p>
        <p className="mt-2 text-xs text-faint">
          Full tables, per-seed figures and method: <code>{REFERENCE_RUN.reportPath}</code>.
        </p>
      </Card>
    </Reveal>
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
    <>
      <PageHeader
        title="Benchmark"
        description="The same seeded network failure, the same workload, three clients: a conventional reactive app, the same offline queue without prediction, and WebPulse. Then we count what actually reached the server."
      />
      <div className="stagger grid gap-4 xl:grid-cols-3">
        <Card title="Run a comparison" icon={FlaskRound} className="xl:col-span-2">
          <p className="text-sm text-muted">
            One task write every 500 ms, sent at the same time by all three clients, each with its
            own workspace and simulation session. The queue-only client shows what the prediction
            adds on top of the queue.
          </p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="text-xs text-muted">
              Scenario
              <select
                className="mt-1.5 block"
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
            <label className="text-xs text-muted">
              Seed
              <input
                type="number"
                min={0}
                className="num mt-1.5 block w-24"
                value={seed}
                disabled={running}
                onChange={(e) => setSeed(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              />
            </label>
            {running ? (
              <button className="btn btn-danger" onClick={() => abort.current?.abort()}>
                <Square className="h-3.5 w-3.5" aria-hidden />
                Cancel
              </button>
            ) : (
              <button
                className="btn btn-primary"
                disabled={simEnabled === false}
                onClick={() => void start()}
              >
                <Play className="h-4 w-4" aria-hidden />
                Run benchmark (~{Math.round(total / 1000) + 15} s)
              </button>
            )}
          </div>
          {simEnabled === false && (
            <p className="mt-3 text-sm text-mode-degraded">
              Simulation is disabled on this server, so the benchmark can&apos;t inject faults.
            </p>
          )}
          {progress && (
            <div
              className="mt-5 space-y-3 rounded-xl border border-line bg-bg/40 p-4 text-sm"
              role="status"
            >
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <span className="num">
                  {progress.stage}…{' '}
                  {Math.min(
                    Math.round(progress.elapsedMs / 1000),
                    Math.round(progress.totalMs / 1000),
                  )}{' '}
                  / {Math.round(progress.totalMs / 1000)} s
                </span>
                <ModeBadge mode={progress.webpulseMode} />
              </div>
              <ProgressBar value={progress.elapsedMs / progress.totalMs} />
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-line p-2.5">
                  <div className="text-faint">Baseline</div>
                  <div className="mt-1">
                    <b className="num text-ink">{progress.baseline.acked}</b> saved ·{' '}
                    <b className="num text-mode-critical">{progress.baseline.lost}</b> lost
                  </div>
                </div>
                <div className="rounded-lg border border-accent/40 p-2.5">
                  <div className="text-accent">WebPulse</div>
                  <div className="mt-1">
                    <b className="num text-ink">{progress.webpulse.acked}</b> synced ·{' '}
                    <b className="num text-ink">{progress.webpulse.waiting}</b> queued
                  </div>
                </div>
              </div>
            </div>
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
        <Card title="Method, in brief" icon={BookOpen}>
          <ul className="space-y-2.5 text-xs text-muted">
            <li>
              <b className="text-ink">Baseline:</b> direct request per action, user waits, no retry.{' '}
              <b className="text-ink">WebPulse:</b> local save, queue, prediction and adaptation
              (same code as this app).
            </li>
            <li>
              Lost = intended − acknowledged. Duplicates = tasks whose server version exceeds the
              intended writes. Integrity = field-by-field diff of the final server state.
            </li>
            <li>
              Prediction is scored from this run&apos;s samples, replayed in time order (no future
              data). Zero denominators show N/A.
            </li>
            <li>
              Faults are real (delays, 503s, hangs, dropped sockets) but the scenario is simulated.
              Browser connection limits add some noise; <code>npm run bench</code> gives the
              reference figures.
            </li>
          </ul>
        </Card>
      </div>
      {result ? <Results r={result} /> : !progress && <ReferenceResults />}
    </>
  );
}
