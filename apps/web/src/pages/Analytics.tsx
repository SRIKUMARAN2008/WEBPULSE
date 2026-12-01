import { NETWORK_MODES, type NetworkMode, type Sample } from '@webpulse/core';
import { useEffect, useState } from 'react';
import { LineChart } from '../components/LineChart';
import { EventList } from '../components/panels';
import { Card, fmtTime, MODE_HEX, MODE_STYLE, SimBadge } from '../components/ui';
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
      <div className="flex h-3 overflow-hidden rounded" aria-hidden>
        {counts.map((c) => (
          <span key={c.m} style={{ width: `${(c.n / total) * 100}%`, background: MODE_HEX[c.m] }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {counts.map((c) => (
          <li key={c.m} className={MODE_STYLE[c.m].text}>
            {MODE_STYLE[c.m].label}: <span className="num">{c.n} s</span> (
            {Math.round((c.n / total) * 100)}%)
          </li>
        ))}
      </ul>
    </div>
  );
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
    <div className="max-h-96 overflow-auto">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-surface text-xs text-muted">
          <tr>
            <th className="py-1 pr-3 font-medium">Time</th>
            <th className="py-1 pr-3 font-medium">Kind</th>
            <th className="py-1 pr-3 font-medium">Latency</th>
            <th className="py-1 pr-3 font-medium">Outcome</th>
            <th className="py-1 font-medium">Source</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {samples.map((s, i) => (
            <tr key={`${s.t}-${i}`}>
              <td className="num py-1 pr-3 text-xs text-muted">{fmtTime(s.t)}</td>
              <td className="py-1 pr-3">{s.kind}</td>
              <td className="num py-1 pr-3">{s.latencyMs === null ? '—' : `${s.latencyMs} ms`}</td>
              <td className={`py-1 pr-3 ${s.ok ? 'text-mode-healthy' : 'text-mode-critical'}`}>
                {s.ok
                  ? `ok${s.status ? ` ${s.status}` : ''}`
                  : s.timeout
                    ? 'timeout'
                    : s.status
                      ? `HTTP ${s.status}`
                      : 'network error'}
              </td>
              <td className="py-1">
                {s.simulated ? <SimBadge /> : <span className="text-xs text-muted">real</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {samples.length === 0 && <p className="text-sm text-faint">No samples yet.</p>}
    </div>
  );
}

export default function Analytics() {
  const history = useApp((s) => s.history);
  const times = history.map((p) => p.t);
  const modes = history.map((p) => p.mode);
  const anySimulated = history.some((p) => p.simulated);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Latency (ms), last 5 minutes" aside={anySimulated ? <SimBadge /> : null}>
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
              color: '#94a3b8',
              dashed: true,
              values: history.map((p) => p.p50LatencyMs),
            },
          ]}
        />
      </Card>
      <Card title="Failures (10 s window)">
        <LineChart
          title="Failure and timeout rate over the last five minutes"
          times={times}
          modes={modes}
          yMax={1}
          formatY={pctFmt}
          series={[
            { label: 'Failure rate', color: '#fb7185', values: history.map((p) => p.failureRate) },
            {
              label: 'Timeout rate',
              color: '#fbbf24',
              dashed: true,
              values: history.map((p) => p.timeoutRate),
            },
          ]}
        />
      </Card>
      <Card title="Prediction history">
        <LineChart
          title="Forecast risk and confidence over the last five minutes"
          times={times}
          modes={modes}
          yMax={1}
          formatY={pctFmt}
          series={[
            { label: 'Forecast risk (15 s)', color: '#f472b6', values: history.map((p) => p.risk) },
            {
              label: 'Confidence',
              color: '#a78bfa',
              dashed: true,
              values: history.map((p) => p.confidence),
            },
          ]}
        />
        <p className="mt-2 text-xs text-faint">
          Gaps mean "insufficient evidence": no forecast is made from fewer than 5 samples.
        </p>
      </Card>
      <Card title="State timeline">
        <TimeInMode modes={modes} />
        <div className="mt-4">
          <EventList limit={40} kinds={['transition']} />
        </div>
      </Card>
      <Card title="Adaptation timeline">
        <EventList limit={60} kinds={['adaptation', 'prefetch', 'sync']} />
      </Card>
      <Card title="Raw samples (newest first)">
        <SampleTable />
      </Card>
    </div>
  );
}
