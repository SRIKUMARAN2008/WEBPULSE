import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  FlaskConical,
  Gauge,
  Radar,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router';
import { ForecastHorizon } from '@/components/ForecastHorizon';
import { NetworkTimeline } from '@/components/charts';
import { Brand } from '@/components/Shell';
import { ContainerScroll } from '@/components/ui/container-scroll-animation';
import { Reveal } from '@/components/ui/scroll-reveal';
import { AnimatedNumber, fmtMs, fmtPct, MODE_HEX, MODE_STYLE, ModeBadge } from '@/components/ui';
import { useApp } from '@/stores/app';

/*
 * Landing page at /welcome, outside the dashboard shell. The hero is the container-scroll
 * effect, and the "screen" inside it is the running app's own live readings, not a screenshot.
 */

const STEPS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Activity,
    title: 'Measure',
    body: 'Every request this tab makes is timed and scored: latency, jitter, failures, timeouts.',
  },
  {
    icon: Radar,
    title: 'Forecast',
    body: 'A weighted, explainable score estimates the risk of degradation over the next few seconds.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Adapt',
    body: 'Before the connection fails, the app changes how it loads, syncs, caches and computes.',
  },
  {
    icon: ArrowLeftRight,
    title: 'Sync',
    body: 'Edits save on the device first and queue through outages, then sync back without loss.',
  },
];

/** The shell paints the live mode colour onto the page; the landing page does the same. */
function useModeColour() {
  const mode = useApp((s) => s.evaluation?.mode);
  useEffect(() => {
    document.documentElement.style.setProperty('--mode', MODE_HEX[mode ?? 'STABLE']);
  }, [mode]);
}

function LivePreview() {
  const evaluation = useApp((s) => s.evaluation);
  const history = useApp((s) => s.history);

  if (!evaluation) {
    return (
      <div className="grid h-full place-items-center p-6 text-center" aria-busy="true">
        <div>
          <p className="eyebrow">Live · this tab</p>
          <p className="display mt-2 text-2xl font-semibold text-muted">Gathering evidence…</p>
          <p className="mt-1 text-sm text-faint">The first readings arrive in a few seconds.</p>
        </div>
      </div>
    );
  }

  const { features: f, prediction: p } = evaluation;
  const mode = MODE_STYLE[evaluation.mode];
  return (
    <div className="flex h-full flex-col gap-4 p-3 md:p-2">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Live · this tab, right now</p>
          <div className="mt-2 flex items-center gap-3">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${mode.dot} animate-pulse-dot`}
              aria-hidden
            />
            <span
              className={`display text-4xl font-semibold leading-none md:text-5xl ${mode.text}`}
            >
              {mode.label}
            </span>
          </div>
        </div>
        <div className="flex gap-6 text-right">
          <div>
            <div className="num text-2xl font-light tracking-tight md:text-3xl">
              <AnimatedNumber value={f.ewmaLatencyMs} />
              <span className="ml-1 text-sm text-faint">ms</span>
            </div>
            <div className="text-xs text-muted">smoothed latency</div>
          </div>
          <div className="max-sm:hidden">
            <div className="num text-2xl font-light tracking-tight md:text-3xl">
              {p.status === 'OK' ? fmtPct(p.risk) : '—'}
            </div>
            <div className="text-xs text-muted">risk score · next {p.horizonS} s</div>
          </div>
        </div>
      </div>
      <ForecastHorizon evaluation={evaluation} history={history} height={170} />
      <div className="hidden md:block">
        <NetworkTimeline points={history} />
      </div>
      <p className="mt-auto text-xs text-faint">
        Median {fmtMs(f.p50LatencyMs)} · jitter {fmtMs(f.jitterMs)} · failures{' '}
        {fmtPct(f.failureRateShort)} over the last 10 s
      </p>
    </div>
  );
}

export default function Landing() {
  useModeColour();
  const mode = useApp((s) => s.evaluation?.mode);

  return (
    <div className="min-h-dvh overflow-x-clip">
      <div
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[40rem]"
        style={{
          background:
            'radial-gradient(60% 70% at 50% -10%, color-mix(in oklab, var(--mode) 14%, transparent), transparent 70%)',
        }}
        aria-hidden
      />
      <header className="sticky top-0 z-20 border-b border-line/60 bg-bg/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Brand />
          <div className="flex items-center gap-3">
            {mode && (
              <span className="max-sm:hidden">
                <ModeBadge mode={mode} />
              </span>
            )}
            <Link to="/" className="btn btn-primary btn-sm">
              Open the dashboard
              <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </header>

      <main id="main">
        <ContainerScroll
          offset={['start start', 'end end']}
          titleComponent={
            <div className="mb-16 px-2 md:mb-24">
              <p className="eyebrow">Predictive · network-aware · offline-first</p>
              <h1 className="display mt-4 text-3xl font-semibold text-muted md:text-4xl">
                Your app should know the network is failing{' '}
                <span className="mt-2 block text-5xl leading-[0.95] text-ink md:text-[6rem]">
                  before it fails.
                </span>
              </h1>
              <p className="mx-auto mt-5 max-w-xl text-sm text-muted md:text-base">
                WebPulse measures every request, forecasts the next few seconds and changes how the
                app behaves before the connection drops, so nothing you do is lost.
              </p>
            </div>
          }
        >
          <LivePreview />
        </ContainerScroll>

        <section aria-labelledby="how" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <Reveal>
            <p className="eyebrow">How it works</p>
            <h2 id="how" className="display mt-2 text-3xl font-semibold md:text-4xl">
              Four steps, running on every request.
            </h2>
          </Reveal>
          <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <Reveal delay={i * 0.08} className="card h-full">
                  <div className="flex items-center gap-3">
                    <span className="grid h-9 w-9 place-items-center rounded-lg border border-line-strong bg-surface-3">
                      <s.icon
                        className="h-4 w-4 text-[var(--mode)]"
                        strokeWidth={1.75}
                        aria-hidden
                      />
                    </span>
                    <span className="num text-xs text-faint">0{i + 1}</span>
                  </div>
                  <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
                  <p className="mt-1.5 text-sm text-muted">{s.body}</p>
                </Reveal>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="try" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
          <Reveal className="card overflow-hidden p-8 md:p-12">
            <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
              <div className="max-w-xl">
                <p className="eyebrow">Try it</p>
                <h2 id="try" className="display mt-2 text-3xl font-semibold md:text-4xl">
                  Break the network on purpose.
                </h2>
                <p className="mt-3 text-sm text-muted md:text-base">
                  The Sim Lab injects real faults (delays, 503s, hangs, dropped sockets) into this
                  tab only. Watch the forecast rise, the app adapt and your queued edits sync back.
                  The benchmark runs the same failure against a conventional app and counts what
                  reached the server.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link to="/sim" className="btn btn-primary">
                  <FlaskConical className="h-4 w-4" aria-hidden />
                  Open Sim Lab
                </Link>
                <Link to="/benchmark" className="btn">
                  <Gauge className="h-4 w-4" aria-hidden />
                  Run the benchmark
                </Link>
              </div>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-line py-6 text-center text-xs text-faint">
        WebPulse · predictive, network-aware workspace · SNH&apos;26
      </footer>
    </div>
  );
}
