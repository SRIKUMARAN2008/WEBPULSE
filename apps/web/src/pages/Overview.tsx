import type { Contributor, Prediction } from '@webpulse/core';
import { NetworkTimeline, RiskGauge, TimelineLegend } from '../components/charts';
import { AdaptationPanel, EventList } from '../components/panels';
import { Card, fmtMs, fmtPct, ModeBadge, RISK_STYLE, SimBadge, Stat } from '../components/ui';
import { useApp } from '../stores/app';

const FEATURE_LABEL: Record<string, string> = {
  latencyLevel: 'Current latency',
  projectedLatency: 'Projected latency in 15 s',
  latencyTrend: 'Latency trend',
  jitter: 'Jitter',
  failureRate: 'Failure rate',
  failureRateRising: 'Failures increasing',
  timeoutRate: 'Timeouts',
  consecutiveFailures: 'Consecutive failures',
};

function forecastText(p: Prediction): string {
  if (p.status !== 'OK') return '';
  if (p.timeToThresholdS === 0) return 'Latency is above the degradation threshold now.';
  if (p.timeToThresholdS !== null && p.timeToThresholdS <= p.horizonS) {
    return `Degradation likely within ~${Math.max(1, Math.round(p.timeToThresholdS))} s.`;
  }
  if (p.category === 'low') return `No degradation expected in the next ${p.horizonS} s.`;
  return `Elevated chance of degradation in the next ${p.horizonS} s.`;
}

function Why({ contributors }: { contributors: Contributor[] }) {
  const top = contributors.filter((c) => c.contribution > 0.05).slice(0, 3);
  if (top.length === 0) return <p className="text-xs text-faint">No warning signals.</p>;
  return (
    <ul className="space-y-1 text-xs">
      {top.map((c) => (
        <li key={c.feature} className="flex items-center gap-2">
          <span className="w-40 shrink-0 text-muted">{FEATURE_LABEL[c.feature] ?? c.feature}</span>
          <span className="h-1.5 flex-1 rounded bg-line">
            <span
              className="block h-1.5 rounded bg-pink-400"
              style={{ width: `${Math.min(100, (c.contribution / 3) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function Overview() {
  const evaluation = useApp((s) => s.evaluation);
  const history = useApp((s) => s.history);
  const lastSample = useApp((s) => s.lastSample);

  if (!evaluation) {
    return <p className="text-muted">Starting the network monitor…</p>;
  }
  const { features: f, prediction: p, policy } = evaluation;

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Network state" aside={lastSample?.simulated ? <SimBadge /> : null}>
        <ModeBadge mode={evaluation.mode} size="lg" />
        <p className="mt-2 text-sm text-muted">{evaluation.reasons.join(' · ')}</p>
        <div className="mt-4 grid grid-cols-2 gap-4">
          <Stat
            label="Latency (EWMA)"
            value={fmtMs(f.ewmaLatencyMs)}
            hint={`median ${fmtMs(f.p50LatencyMs)}`}
          />
          <Stat label="Jitter" value={fmtMs(f.jitterMs)} hint={`${f.shortCount} samples / 10 s`} />
          <Stat
            label="Failure rate"
            value={fmtPct(f.failureRateShort)}
            hint={`60 s: ${fmtPct(f.failureRateLong)}`}
          />
          <Stat
            label="Latency trend"
            value={
              f.latencySlopeMsPerS === null
                ? '—'
                : `${f.latencySlopeMsPerS >= 0 ? '+' : ''}${Math.round(f.latencySlopeMsPerS)} ms/s`
            }
            hint={`${f.consecutiveFailures} consecutive failures`}
          />
        </div>
      </Card>

      <Card title={`Forecast · next ${p.horizonS} s`}>
        {p.status === 'OK' ? (
          <div className="space-y-3">
            <div className="flex items-center gap-4">
              <RiskGauge prediction={p} />
              <div>
                <div className={`text-lg font-semibold capitalize ${RISK_STYLE[p.category]}`}>
                  {p.category} risk
                </div>
                <div className="text-xs text-muted">
                  confidence {fmtPct(p.confidence)} · {p.sampleCount} samples
                </div>
              </div>
            </div>
            <p className="text-sm">{forecastText(p)}</p>
            <div>
              <div className="mb-1 text-xs text-muted">Why</div>
              <Why contributors={p.contributors} />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-lg font-semibold text-muted">Insufficient evidence</p>
            <p className="text-sm text-muted">
              {p.sampleCount} of {p.minSamples} samples needed in the last minute. No forecast is
              shown until there is enough data.
            </p>
          </div>
        )}
        <p className="mt-3 text-[11px] text-faint">
          Statistical heuristic (weighted features → logistic score). Not a machine-learning model.
        </p>
      </Card>

      <Card title="Adaptations in effect">
        <AdaptationPanel policy={policy} />
      </Card>

      <Card title="Last 2 minutes" className="lg:col-span-2">
        <NetworkTimeline points={history} />
        <TimelineLegend />
      </Card>

      <Card title="Recent events">
        <EventList limit={10} />
      </Card>
    </div>
  );
}
