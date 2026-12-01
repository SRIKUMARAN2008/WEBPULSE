import type { Contributor, Prediction } from '@webpulse/core';
import {
  Activity,
  ArrowRight,
  ChartSpline,
  FlaskConical,
  Radar,
  ScrollText,
  SlidersHorizontal,
} from 'lucide-react';
import { Link } from 'react-router';
import { NetworkTimeline, RiskGauge, TimelineLegend } from '../components/charts';
import { DemoGuide } from '../components/DemoGuide';
import { ForecastHorizon } from '../components/ForecastHorizon';
import { AdaptationPanel, EventList } from '../components/panels';
import {
  AnimatedNumber,
  Card,
  fmtMs,
  fmtPct,
  MODE_STYLE,
  PageHeader,
  ProgressBar,
  RISK_STYLE,
  SimBadge,
  Stat,
} from '../components/ui';
import { Reveal } from '@/components/ui/scroll-reveal';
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
    <ul className="space-y-2 text-xs">
      {top.map((c) => (
        <li key={c.feature} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3">
          <span className="truncate text-muted">{FEATURE_LABEL[c.feature] ?? c.feature}</span>
          <span className="h-1.5 rounded-full bg-line">
            <span
              className="block h-1.5 rounded-full bg-risk transition-[width] duration-500"
              style={{ width: `${Math.min(100, (c.contribution / 3) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-4 xl:grid-cols-12" aria-busy="true">
      {[
        'h-[26rem] xl:col-span-8',
        'h-[26rem] xl:col-span-4',
        'h-72 xl:col-span-8',
        'h-72 xl:col-span-4',
      ].map((c) => (
        <div key={c} className={`card animate-pulse ${c}`} />
      ))}
    </div>
  );
}

export default function Overview() {
  const evaluation = useApp((s) => s.evaluation);
  const history = useApp((s) => s.history);
  const lastSample = useApp((s) => s.lastSample);

  const header = (
    <PageHeader
      eyebrow="Monitor · live"
      title="Network overview"
      description="WebPulse measures every request, forecasts the next few seconds and changes how the app behaves before the connection fails."
      actions={
        <Link to="/sim" className="btn">
          <FlaskConical className="h-4 w-4" aria-hidden />
          Simulate a failure
        </Link>
      }
    />
  );

  if (!evaluation) {
    return (
      <>
        {header}
        <DemoGuide />
        <h2 className="sr-only">Starting the network monitor</h2>
        <Skeleton />
      </>
    );
  }
  const { features: f, prediction: p, policy } = evaluation;
  const mode = MODE_STYLE[evaluation.mode];
  const slope = f.latencySlopeMsPerS;

  return (
    <>
      {header}
      <DemoGuide />
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="stagger flex min-w-0 flex-col gap-4 xl:col-span-8">
          <Card
            title="Network state"
            icon={Activity}
            className="overflow-hidden"
            aside={lastSample?.simulated ? <SimBadge /> : null}
          >
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-3.5">
                  <span
                    className={`h-3 w-3 shrink-0 rounded-full ${mode.dot} ${mode.text} animate-pulse-dot`}
                    aria-hidden
                  />
                  <span
                    key={evaluation.mode}
                    className={`display mode-word text-5xl font-semibold leading-none sm:text-6xl ${mode.text}`}
                  >
                    {mode.label}
                  </span>
                </div>
                <p className="mt-3 max-w-md text-sm text-muted">{evaluation.reasons.join(' · ')}</p>
              </div>
              <div className="sm:text-right">
                <div className="num text-4xl font-light tracking-tight">
                  <AnimatedNumber value={f.ewmaLatencyMs} />
                  <span className="ml-1 text-base text-faint">ms</span>
                </div>
                <div className="text-xs text-muted">smoothed latency</div>
              </div>
            </div>
            <div className="mt-5">
              <ForecastHorizon evaluation={evaluation} history={history} />
            </div>
            <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-5 md:grid-cols-4">
              <Stat
                label="Median latency"
                value={fmtMs(f.p50LatencyMs)}
                hint={`${f.shortCount} samples / 10 s`}
              />
              <Stat label="Jitter" value={fmtMs(f.jitterMs)} hint="spread between requests" />
              <Stat
                label="Failure rate"
                value={fmtPct(f.failureRateShort)}
                hint={`60 s: ${fmtPct(f.failureRateLong)}`}
                tone={f.failureRateShort > 0 ? 'text-mode-critical' : undefined}
              />
              <Stat
                label="Latency trend"
                value={slope === null ? '—' : `${slope >= 0 ? '+' : ''}${Math.round(slope)} ms/s`}
                hint={`${f.consecutiveFailures} consecutive failures`}
                tone={slope !== null && slope > 20 ? 'text-mode-degraded' : undefined}
              />
            </div>
          </Card>

          <Card title="Last 2 minutes" icon={ChartSpline}>
            <NetworkTimeline points={history} />
            <TimelineLegend />
          </Card>
        </div>

        <div className="stagger flex min-w-0 flex-col gap-4 xl:col-span-4">
          <Card title={`Forecast · next ${p.horizonS} s`} icon={Radar}>
            {p.status === 'OK' ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <RiskGauge prediction={p} />
                  <div className="min-w-0">
                    <div className={`text-lg font-semibold capitalize ${RISK_STYLE[p.category]}`}>
                      {p.category} risk
                    </div>
                    <div className="mt-0.5 text-xs text-muted">
                      confidence <span className="num text-ink">{fmtPct(p.confidence)}</span>
                    </div>
                    <div className="text-xs text-muted">
                      <span className="num text-ink">{p.sampleCount}</span> samples
                    </div>
                  </div>
                </div>
                <p className="text-sm">{forecastText(p)}</p>
                <div>
                  <div className="eyebrow mb-2">Why</div>
                  <Why contributors={p.contributors} />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="display text-2xl font-semibold text-muted">Gathering evidence</p>
                <ProgressBar value={p.sampleCount / p.minSamples} />
                <p className="text-sm text-muted">
                  {p.sampleCount} of {p.minSamples} samples in the last minute. No forecast is shown
                  until there is enough data.
                </p>
              </div>
            )}
            <p className="mt-4 border-t border-line pt-3 text-[11px] text-faint">
              Statistical heuristic (weighted features → logistic score). Not a machine-learning
              model.
            </p>
          </Card>

          <Card title="Adaptations in effect" icon={SlidersHorizontal} className="flex-1">
            <AdaptationPanel policy={policy} />
          </Card>
        </div>

        <Reveal className="xl:col-span-12">
          <Card
            title="Recent events"
            icon={ScrollText}
            aside={
              <Link to="/analytics" className="btn btn-ghost btn-sm">
                All analytics <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            }
          >
            <EventList limit={10} />
          </Card>
        </Reveal>
      </div>
    </>
  );
}
