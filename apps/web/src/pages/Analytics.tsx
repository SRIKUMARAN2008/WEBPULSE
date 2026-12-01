import { NETWORK_MODES, type NetworkMode, type Sample } from '@webpulse/core';
import {
  ChartSpline,
  CircleAlert,
  GitBranch,
  Radar,
  Rows3,
  SlidersHorizontal,
  Timer,
  TrendingUp,
  Waypoints,
} from 'lucide-react';
import { PeakChart } from '@/components/ui/peak-chart';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { LineChart } from '../components/LineChart';
import { EventList } from '../components/panels';
import {
  Card,
  fmtMs,
  fmtPct,
  fmtTime,
  Metric,
  MODE_HEX,
  MODE_STYLE,
  PageHeader,
  SimBadge,
} from '../components/ui';
import { engine } from '../lib/context';
import { useApp, type HistoryPoint } from '../stores/app';

const PEAK_WINDOWS: Record<string, number> = { '30 s': 30_000, '1 min': 60_000, '5 min': 300_000 };
const PEAK_PERIODS = Object.keys(PEAK_WINDOWS);
const PEAK_BUCKETS = 30;
const PEAK_FONT = "'Geist Variable', ui-sans-serif, system-ui, 'Segoe UI', Roboto, sans-serif";

/**
 * Worst EWMA latency per time bucket over the window. Buckets are aligned to wall-clock time, so a
 * new sample only moves the newest bucket and the line morphs once per bucket, not every second.
 */
function peakLatency(history: HistoryPoint[], windowMs: number) {
  const size = windowMs / PEAK_BUCKETS;
  const now = history.at(-1)?.t;
  if (now === undefined) return null;
  const firstKey = Math.floor(now / size) - PEAK_BUCKETS + 1;
  const max: (number | null)[] = new Array<number | null>(PEAK_BUCKETS).fill(null);
  let peak: { v: number; t: number } | null = null;
  let sum = 0;
  let n = 0;
  for (const p of history) {
    const k = Math.floor(p.t / size) - firstKey;
    if (k < 0 || p.latencyMs === null) continue;
    max[k] = Math.max(max[k] ?? -Infinity, p.latencyMs);
    if (!peak || p.latencyMs > peak.v) peak = { v: p.latencyMs, t: p.t };
    sum += p.latencyMs;
    n++;
  }
  const start = max.findIndex((v) => v !== null);
  if (!peak || start < 0) return null;
  const data: number[] = [];
  const labels: string[] = [];
  let carry = 0;
  for (let k = start; k < PEAK_BUCKETS; k++) {
    // An offline stretch has no latency; hold the last value rather than drawing a false dip.
    carry = max[k] ?? carry;
    data.push(Math.round(carry));
    labels.push(fmtTime((firstKey + k) * size));
  }
  return { data, labels, peak, avg: sum / n };
}

/** Width of the element, rounded so a window resize doesn't repaint the glow on every pixel. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setWidth(Math.floor(e.contentRect.width / 10) * 10);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

function PeakLatency({ history }: { history: HistoryPoint[] }) {
  const [period, setPeriod] = useState('5 min');
  const [ref, boxWidth] = useWidth<HTMLDivElement>();
  const stats = useMemo(() => peakLatency(history, PEAK_WINDOWS[period]!), [history, period]);
  const mode = history.at(-1)?.mode;
  const cardWidth = Math.max(240, Math.min(380, boxWidth - 40));

  return (
    <section
      ref={ref}
      aria-label="Peak latency"
      className="relative isolate overflow-hidden rounded-2xl border border-line"
      style={{ height: Math.round(cardWidth * (696 / 540)) + 40 }}
    >
      {boxWidth > 0 && (
        <PeakChart
          backdrop
          width={cardWidth}
          font={PEAK_FONT}
          accent={mode ? MODE_HEX[mode] : '#8ea2ff'}
          data={stats?.data ?? []}
          labels={stats?.labels ?? []}
          value={stats ? Math.round(stats.peak.v) : 0}
          valueSuffix="ms"
          trend="none"
          title="Peak latency"
          caption={
            stats
              ? `Worst at ${fmtTime(stats.peak.t)} · average ${fmtMs(stats.avg)}`
              : 'Waiting for the first samples'
          }
          updatedText={mode ? `Live · ${MODE_STYLE[mode].label}` : 'Live'}
          periods={PEAK_PERIODS}
          period={period}
          onPeriodChange={setPeriod}
          formatValue={(v) => `${Math.round(v)} ms`}
        />
      )}
    </section>
  );
}

const pctFmt = (v: number) => `${Math.round(v * 100)}%`;
const msFmt = (v: number) => `${Math.round(v)}`;

/** Live value chips for a card header: a coloured tick, a label and the latest reading. */
function Readout({ items }: { items: { label: string; value: string; color: string }[] }) {
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {items.map((it) => (
        <span
          key={it.label}
          className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px]"
          style={{
            borderColor: `color-mix(in oklab, ${it.color} 35%, transparent)`,
            background: `color-mix(in oklab, ${it.color} 10%, transparent)`,
          }}
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ background: it.color, boxShadow: `0 0 8px ${it.color}` }}
            aria-hidden
          />
          <span className="text-muted">{it.label}</span>
          <span className="num font-medium text-ink">{it.value}</span>
        </span>
      ))}
    </div>
  );
}

/** Latest non-null value of a series. */
function latest<T>(values: (T | null)[]): T | null {
  for (let k = values.length - 1; k >= 0; k--) if (values[k] !== null) return values[k]!;
  return null;
}

/** 31 → "31s", 125 → "2m 05s". History holds one point per second. */
function fmtDur(s: number) {
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

/** Consecutive points in the same mode, oldest first. */
function modeRuns(history: HistoryPoint[]) {
  const runs: { mode: NetworkMode; from: number; to: number; n: number }[] = [];
  for (const p of history) {
    const last = runs.at(-1);
    if (last && last.mode === p.mode) {
      last.to = p.t;
      last.n++;
    } else runs.push({ mode: p.mode, from: p.t, to: p.t, n: 1 });
  }
  return runs;
}

function StateTimeline({ history }: { history: HistoryPoint[] }) {
  const runs = useMemo(() => modeRuns(history), [history]);
  const total = history.length;
  const current = runs.at(-1);
  if (!current) return <p className="py-6 text-center text-sm text-faint">No samples yet.</p>;
  const hex = MODE_HEX[current.mode];
  const counts = NETWORK_MODES.map((m) => ({
    m,
    n: runs.filter((r) => r.mode === m).reduce((s, r) => s + r.n, 0),
  })).filter((c) => c.n > 0);

  return (
    <div>
      <div className="flex items-end justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="relative grid h-9 w-9 place-items-center" aria-hidden>
            <span
              className="absolute inset-0 animate-ping rounded-full opacity-30"
              style={{ background: hex, animationDuration: '2.4s' }}
            />
            <span
              className="h-3.5 w-3.5 rounded-full"
              style={{ background: hex, boxShadow: `0 0 14px 2px ${hex}` }}
            />
          </span>
          <div>
            <div className="text-[11px] uppercase tracking-[0.14em] text-faint">Now</div>
            <div className="display text-2xl font-semibold leading-none" style={{ color: hex }}>
              {MODE_STYLE[current.mode].label}
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="num text-2xl font-medium leading-none text-ink">{fmtDur(current.n)}</div>
          <div className="mt-1 text-xs text-muted">in this mode</div>
        </div>
      </div>

      <div
        className="glow-chart mt-5"
        style={{ '--glow': hex } as CSSProperties}
        role="img"
        aria-label={`Network mode over time: ${runs.map((r) => `${MODE_STYLE[r.mode].label} ${fmtDur(r.n)}`).join(', ')}`}
      >
        <div className="px-3.5 pb-2 pt-3">
          <div className="flex h-10 gap-[3px]">
            {runs.map((r, k) => (
              <span
                key={r.from}
                title={`${MODE_STYLE[r.mode].label} · ${fmtDur(r.n)} · ${fmtTime(r.from)}–${fmtTime(r.to)}`}
                className="relative min-w-[3px] rounded-md"
                style={{
                  flexGrow: r.n,
                  flexBasis: 0,
                  background: `linear-gradient(to top, ${MODE_HEX[r.mode]}, color-mix(in oklab, ${MODE_HEX[r.mode]} 30%, transparent))`,
                  boxShadow: `0 0 16px -2px color-mix(in oklab, ${MODE_HEX[r.mode]} 70%, transparent), inset 0 1px 0 rgb(255 255 255 / 0.35)`,
                }}
              >
                {k === runs.length - 1 && (
                  <span
                    className="absolute -right-[3px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full bg-white"
                    style={{ boxShadow: `0 0 10px 3px ${MODE_HEX[r.mode]}` }}
                    aria-hidden
                  />
                )}
              </span>
            ))}
          </div>
          <div className="num mt-2 flex justify-between text-[10px] text-[rgb(206_214_236/0.6)]">
            <span>{fmtTime(runs[0]!.from)}</span>
            <span>now</span>
          </div>
        </div>
      </div>

      <ul className="mt-4 space-y-2.5">
        {counts.map((c) => {
          const pct = c.n / total;
          return (
            <li key={c.m} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3 text-xs">
              <span className="flex items-center gap-2 text-muted">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: MODE_HEX[c.m], boxShadow: `0 0 8px ${MODE_HEX[c.m]}` }}
                  aria-hidden
                />
                {MODE_STYLE[c.m].label}
              </span>
              <span className="h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                <span
                  className="block h-full rounded-full transition-[width] duration-700"
                  style={{
                    width: `${Math.max(2, pct * 100)}%`,
                    background: `linear-gradient(90deg, color-mix(in oklab, ${MODE_HEX[c.m]} 40%, transparent), ${MODE_HEX[c.m]})`,
                  }}
                />
              </span>
              <span className="num text-ink">
                {fmtDur(c.n)} <span className="text-faint">· {Math.round(pct * 100)}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function outcome(s: Sample): string {
  if (s.ok) return `ok${s.status ? ` ${s.status}` : ''}`;
  if (s.timeout) return 'timeout';
  return s.status ? `HTTP ${s.status}` : 'network error';
}

function SampleTable() {
  const [samples, setSamples] = useState<Sample[]>([]);
  useEffect(() => {
    const read = () => setSamples(engine.history.toArray().slice(-40).reverse());
    read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="scroll-thin max-h-96 overflow-auto">
      <table className="data-table">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr>
            <th>Time</th>
            <th>Kind</th>
            <th>Latency</th>
            <th>Outcome</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {samples.map((s, i) => (
            <tr key={`${s.t}-${i}`}>
              <td className="num text-xs text-muted">{fmtTime(s.t)}</td>
              <td className="text-muted">{s.kind}</td>
              <td className="num">{s.latencyMs === null ? '—' : `${s.latencyMs} ms`}</td>
              <td>
                <span
                  className={`chip ${s.ok ? 'border-mode-healthy/30 bg-mode-healthy/10 text-mode-healthy' : 'border-mode-critical/30 bg-mode-critical/10 text-mode-critical'}`}
                >
                  {outcome(s)}
                </span>
              </td>
              <td>
                {s.simulated ? <SimBadge /> : <span className="text-xs text-muted">real</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {samples.length === 0 && (
        <p className="py-6 text-center text-sm text-faint">No samples yet.</p>
      )}
    </div>
  );
}

export default function Analytics() {
  const history = useApp((s) => s.history);
  const events = useApp((s) => s.events);
  const times = history.map((p) => p.t);
  const modes = history.map((p) => p.mode);
  const anySimulated = history.some((p) => p.simulated);

  const summary = useMemo(() => {
    const lat = history.map((p) => p.latencyMs).filter((v): v is number => v !== null);
    const healthy = history.filter((p) => p.mode === 'HEALTHY' || p.mode === 'STABLE').length;
    const fail = history.reduce((s, p) => s + p.failureRate, 0);
    return {
      avg: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null,
      healthy: history.length ? healthy / history.length : null,
      fail: history.length ? fail / history.length : null,
    };
  }, [history]);
  const transitions = events.filter((e) => e.kind === 'transition').length;
  const now = {
    lat: latest(history.map((p) => p.latencyMs)),
    p50: latest(history.map((p) => p.p50LatencyMs)),
    fail: history.at(-1)?.failureRate ?? 0,
    timeout: history.at(-1)?.timeoutRate ?? 0,
    risk: latest(history.map((p) => p.risk)),
    conf: latest(history.map((p) => p.confidence)),
  };
  const anyFailures = history.some((p) => p.failureRate > 0 || p.timeoutRate > 0);

  return (
    <>
      <PageHeader
        eyebrow="Monitor · last 5 minutes"
        title="Analytics"
        description="Every measurement, forecast and decision WebPulse made, on one time axis. Hover a chart to read exact values."
        actions={anySimulated ? <SimBadge /> : null}
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric icon={Timer} label="Average latency" value={fmtMs(summary.avg)} />
        <Metric
          icon={TrendingUp}
          label="Time healthy or stable"
          value={fmtPct(summary.healthy)}
          tone="text-mode-healthy"
        />
        <Metric
          icon={CircleAlert}
          label="Mean failure rate"
          value={fmtPct(summary.fail)}
          tone={summary.fail ? 'text-mode-critical' : ''}
        />
        <Metric icon={GitBranch} label="Mode transitions" value={transitions} />
      </div>
      <div className="stagger mb-4 grid gap-4 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <PeakLatency history={history} />
        <div className="grid min-w-0 gap-4">
          <Card
            title="Latency (ms)"
            icon={ChartSpline}
            aside={
              <Readout
                items={[
                  { label: 'EWMA', value: fmtMs(now.lat), color: 'var(--color-accent)' },
                  { label: 'p50', value: fmtMs(now.p50), color: '#a3a8ba' },
                ]}
              />
            }
          >
            <LineChart
              variant="glow"
              title="Latency over the last five minutes"
              times={times}
              modes={modes}
              formatY={msFmt}
              series={[
                {
                  label: 'EWMA',
                  color: 'var(--color-accent)',
                  values: history.map((p) => p.latencyMs),
                },
                {
                  label: 'Median (10 s)',
                  color: '#a3a8ba',
                  dashed: true,
                  values: history.map((p) => p.p50LatencyMs),
                },
              ]}
            />
          </Card>
          <Card
            title="Failures (10 s window)"
            icon={CircleAlert}
            aside={
              <Readout
                items={[
                  { label: 'fail', value: pctFmt(now.fail), color: '#fb7185' },
                  { label: 'timeout', value: pctFmt(now.timeout), color: '#fbbf24' },
                ]}
              />
            }
          >
            <LineChart
              variant="glow"
              glowColor={anyFailures ? '#fb7185' : MODE_HEX.HEALTHY}
              title="Failure and timeout rate over the last five minutes"
              times={times}
              modes={modes}
              yMax={1}
              formatY={pctFmt}
              series={[
                {
                  label: 'Failure rate',
                  color: '#fb7185',
                  values: history.map((p) => p.failureRate),
                },
                {
                  label: 'Timeout rate',
                  color: '#fbbf24',
                  dashed: true,
                  values: history.map((p) => p.timeoutRate),
                },
              ]}
            />
          </Card>
        </div>
      </div>
      <div className="stagger grid gap-4 lg:grid-cols-2">
        <Card
          title="Prediction history"
          icon={Radar}
          aside={
            <Readout
              items={[
                {
                  label: 'risk',
                  value: now.risk === null ? 'n/a' : pctFmt(now.risk),
                  color: '#f472b6',
                },
                {
                  label: 'conf',
                  value: now.conf === null ? 'n/a' : pctFmt(now.conf),
                  color: '#a78bfa',
                },
              ]}
            />
          }
        >
          <LineChart
            variant="glow"
            title="Forecast risk and confidence over the last five minutes"
            times={times}
            modes={modes}
            yMax={1}
            formatY={pctFmt}
            series={[
              {
                label: 'Forecast risk (15 s)',
                color: '#f472b6',
                values: history.map((p) => p.risk),
              },
              {
                label: 'Confidence',
                color: '#a78bfa',
                dashed: true,
                values: history.map((p) => p.confidence),
              },
            ]}
          />
          <p className="mt-2 text-xs text-faint">
            Gaps mean &ldquo;insufficient evidence&rdquo;: no forecast is made from fewer than 5
            samples.
          </p>
        </Card>
        <Card
          title="State timeline"
          icon={Waypoints}
          aside={
            <span className="chip border-line text-muted">
              <span className="num text-ink">{transitions}</span> change
              {transitions === 1 ? '' : 's'}
            </span>
          }
        >
          <StateTimeline history={history} />
          <div className="mt-5">
            <EventList limit={40} kinds={['transition']} />
          </div>
        </Card>
        <Card title="Adaptation timeline" icon={SlidersHorizontal}>
          <EventList limit={60} kinds={['adaptation', 'prefetch', 'sync']} />
        </Card>
        <Card title="Raw samples (newest first)" icon={Rows3}>
          <SampleTable />
        </Card>
      </div>
    </>
  );
}
