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
import { useEffect, useMemo, useState } from 'react';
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
import { useApp } from '../stores/app';

const pctFmt = (v: number) => `${Math.round(v * 100)}%`;
const msFmt = (v: number) => `${Math.round(v)}`;

function TimeInMode({ modes }: { modes: NetworkMode[] }) {
  const total = modes.length;
  if (total === 0) return null;
  const counts = NETWORK_MODES.map((m) => ({ m, n: modes.filter((x) => x === m).length })).filter(
    (c) => c.n > 0,
  );
  return (
    <div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {counts.map((c) => (
          <span
            key={c.m}
            className="first:rounded-l-full last:rounded-r-full"
            style={{ width: `${(c.n / total) * 100}%`, background: MODE_HEX[c.m] }}
          />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
        {counts.map((c) => (
          <li
            key={c.m}
            className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5"
          >
            <span
              className="h-2 w-2 rounded-sm"
              style={{ background: MODE_HEX[c.m] }}
              aria-hidden
            />
            <span className="text-muted">{MODE_STYLE[c.m].label}</span>
            <span className="num ml-auto text-ink">
              {c.n}s · {Math.round((c.n / total) * 100)}%
            </span>
          </li>
        ))}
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
      <div className="stagger grid gap-4 lg:grid-cols-2">
        <Card title="Latency (ms)" icon={ChartSpline}>
          <LineChart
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
        <Card title="Failures (10 s window)" icon={CircleAlert}>
          <LineChart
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
        <Card title="Prediction history" icon={Radar}>
          <LineChart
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
        <Card title="State timeline" icon={Waypoints}>
          <TimeInMode modes={modes} />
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
