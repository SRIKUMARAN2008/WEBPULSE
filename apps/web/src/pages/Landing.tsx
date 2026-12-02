import {
  Activity,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  FlaskConical,
  Gauge,
  Radar,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { ForecastHorizon } from '@/components/ForecastHorizon';
import { NetworkTimeline } from '@/components/charts';
import { Brand } from '@/components/Shell';
import { ContainerScroll } from '@/components/ui/container-scroll-animation';
import { ImageStreamHero, type StreamImage } from '@/components/ui/image-stream-hero';
import {
  ALERT_MODES,
  AnimatedNumber,
  fmtMs,
  fmtPct,
  MODE_HEX,
  MODE_STYLE,
  ModeBadge,
} from '@/components/ui';
import { useSmoothScroll } from '@/lib/smooth-scroll';
import { useApp } from '@/stores/app';
import { useLandingMotion } from './landing-motion';
import { useTraceDraw } from './use-trace-draw';

/*
 * Landing page at /welcome, outside the dashboard shell. The hero is the container-scroll
 * effect, and the "screen" inside it is the running app's own live readings, not a screenshot.
 */

/** The four stages, in order. Numbered because the order is the point. */
const STEPS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Activity,
    title: 'Measure',
    body: 'Every request this tab makes is timed and scored: latency, jitter, failures, timeouts.',
  },
  {
    icon: Radar,
    title: 'Forecast',
    body: 'A weighted, explainable score estimates the risk of degradation over the next 15 seconds.',
  },
  {
    icon: SlidersHorizontal,
    title: 'Adapt',
    body: 'Before the connection fails, the app changes how it loads, syncs, caches and computes.',
  },
  {
    icon: ArrowLeftRight,
    title: 'Sync',
    body: 'Edits save on the device first, queue through outages, then sync back without loss.',
  },
];

/**
 * Reference figures from `npm run bench` (degrading-network, 3 seeds, re-run 1 Dec), as in the
 * README. Shown as measured, including the row where WebPulse is slower.
 */
const RESULTS: { label: string; baseline: string; queue: string; webpulse: string }[] = [
  { label: 'Writes lost, of 420', baseline: '144', queue: '0', webpulse: '0' },
  { label: 'Time users waited on the network', baseline: '230.6 s', queue: '0 s', webpulse: '0 s' },
  { label: 'Failed sync requests', baseline: '144', queue: '18', webpulse: '1' },
  { label: 'Request body sent', baseline: '21.0 KB', queue: '171.9 KB', webpulse: '67.5 KB' },
  { label: 'Action to server confirmation', baseline: '0.5 s', queue: '8.5 s', webpulse: '10.2 s' },
];

/**
 * Photos for the image corridor, from the data centre out to where the signal drops. Unsplash
 * photos, resized and self-hosted in `public/stream/` because the CSP only allows same-origin
 * images (and so they still load offline once cached).
 */
const STREAM_IMAGES: StreamImage[] = [
  { src: '/stream/server-racks.jpg', alt: 'Server racks with lit ports and fibre cables' },
  { src: '/stream/freight-train.jpg', alt: 'Freight train on the tracks under a grey sky' },
  { src: '/stream/patch-panel.jpg', alt: 'Network cables plugged into a numbered patch panel' },
  { src: '/stream/mountain-road.jpg', alt: 'Truck on a road through a mountain valley' },
  { src: '/stream/earth-at-night.jpg', alt: 'City lights across the Earth at night, from orbit' },
  { src: '/stream/night-bus.jpg', alt: 'Coach parked at dusk below snowy mountains' },
  { src: '/stream/city-aerial.jpg', alt: 'Aerial view of a dense city skyline at sunset' },
  { src: '/stream/plane-wing.jpg', alt: 'Aircraft wing above the clouds' },
  { src: '/stream/train-station.jpg', alt: 'Trains waiting under a station roof' },
  { src: '/stream/desert-road.jpg', alt: 'Empty road through red desert rock' },
];

const REPO = 'https://github.com/SRIKUMARAN2008/WEBPULSE';

/** Header links: the two sections on this page, then the two pages that prove the claims. */
const NAV_LINKS: { label: string; href: string }[] = [
  { label: 'How it works', href: '#how' },
  { label: 'Results', href: '#results' },
  { label: 'Sim Lab', href: '/sim' },
  { label: 'Benchmark', href: '/benchmark' },
];

/** Footer columns, grouped as in the dashboard sidebar. */
const FOOTER_COLUMNS: { title: string; links: { label: string; to: string }[] }[] = [
  {
    title: 'Monitor',
    links: [
      { label: 'Overview', to: '/' },
      { label: 'Analytics', to: '/analytics' },
    ],
  },
  {
    title: 'Work',
    links: [
      { label: 'Workspace', to: '/workspace' },
      { label: 'Sync Center', to: '/sync' },
    ],
  },
  {
    title: 'Lab',
    links: [
      { label: 'Sim Lab', to: '/sim' },
      { label: 'Benchmark', to: '/benchmark' },
      { label: 'Settings', to: '/settings' },
    ],
  },
];

/** A heartbeat-style trace: flat, two beats, flat. Normalised to a length of 2000. */
const TRACE =
  'M0 84 H290 L312 84 L326 58 L344 108 L366 24 L388 96 L402 84 H600 L618 84 L630 66 L646 100 L662 46 L678 84 H1000';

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
          <p className="eyebrow">Live, this tab</p>
          <p className="display mt-2 text-2xl font-medium text-muted">Gathering evidence…</p>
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
          <p className="eyebrow">Live, this tab, right now</p>
          <div className="mt-2 flex items-center gap-3">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${mode.dot} ${ALERT_MODES.has(evaluation.mode) ? 'animate-pulse-dot' : ''}`}
              aria-hidden
            />
            <span className={`display text-4xl font-medium leading-none md:text-5xl ${mode.text}`}>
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

/** Live mode label and smoothed latency for the CTA chip and the footer status line. */
function useLiveStatus() {
  const evaluation = useApp((s) => s.evaluation);
  if (!evaluation) return undefined;
  return {
    mode: evaluation.mode,
    label: MODE_STYLE[evaluation.mode].label,
    dot: MODE_STYLE[evaluation.mode].dot,
    latencyMs: evaluation.features.ewmaLatencyMs,
  };
}

/** The closing call to action: one framed panel, one headline, one live line, two ways in. */
function CtaPanel() {
  const live = useLiveStatus();
  const baseTrace = useTraceDraw<SVGPathElement>();
  return (
    <section aria-labelledby="try" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
      <div
        data-rise
        className="relative isolate overflow-hidden rounded-[28px] border border-line bg-surface px-6 pb-32 pt-16 text-center md:px-12 md:pb-40 md:pt-24"
      >
        {/* Graph-paper grid fading out from the centre, with the heartbeat trace along the base. */}
        <div
          className="pointer-events-none absolute inset-0 -z-10 opacity-60"
          style={{
            backgroundImage:
              'linear-gradient(var(--color-line) 1px, transparent 1px), linear-gradient(90deg, var(--color-line) 1px, transparent 1px)',
            backgroundSize: '44px 44px',
            maskImage: 'radial-gradient(70% 60% at 50% 45%, black, transparent 75%)',
            WebkitMaskImage: 'radial-gradient(70% 60% at 50% 45%, black, transparent 75%)',
          }}
          aria-hidden
        />
        <svg
          viewBox="0 0 1000 120"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 bottom-4 -z-10 h-24 w-full md:bottom-6 md:h-28"
          style={{
            maskImage: 'linear-gradient(90deg, transparent, black 15%, black 85%, transparent)',
            WebkitMaskImage:
              'linear-gradient(90deg, transparent, black 15%, black 85%, transparent)',
          }}
          aria-hidden
        >
          <path
            ref={baseTrace}
            d={TRACE}
            fill="none"
            stroke="var(--mode)"
            strokeOpacity={0.22}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
          <path
            d={TRACE}
            pathLength={2000}
            className="cta-trace-run"
            fill="none"
            stroke="var(--mode)"
            strokeWidth={2.25}
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ filter: 'drop-shadow(0 0 6px var(--mode))' }}
          />
        </svg>

        <p className="inline-flex items-center gap-2 rounded-full border border-line-strong bg-bg/60 px-3 py-1 text-[13px] text-muted backdrop-blur">
          <span
            className={`h-1.5 w-1.5 rounded-full ${live ? live.dot : 'bg-faint'}`}
            aria-hidden
          />
          {live ? (
            <span>
              This tab is <span className="text-ink">{live.label}</span>
              <span className="num"> · {fmtMs(live.latencyMs)}</span>
            </span>
          ) : (
            <span>Reading this tab&apos;s connection…</span>
          )}
        </p>
        <h2
          id="try"
          className="display mx-auto mt-6 max-w-3xl text-4xl font-medium leading-[1.02] md:text-6xl"
        >
          Break the network.
          <span className="block text-muted">Lose nothing.</span>
        </h2>
        <p className="mx-auto mt-5 max-w-[52ch] text-base leading-relaxed text-muted md:text-lg">
          The Sim Lab injects real faults (delays, 503s, hangs, dropped sockets) into this tab only.
          Watch the forecast rise, the app adapt and your queued edits sync back.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <Link to="/sim" className="btn btn-primary h-11 px-5 text-[15px]">
            <FlaskConical className="h-4 w-4" aria-hidden />
            Open Sim Lab
          </Link>
          <Link to="/benchmark" className="btn h-11 px-5 text-[15px]">
            <Gauge className="h-4 w-4" aria-hidden />
            Run the benchmark
          </Link>
        </div>
        <p className="mt-5 text-[13px] text-faint">
          No sign-up, nothing to install. Faults stay inside this tab.
        </p>
      </div>
    </section>
  );
}

const FOOTER_LINK = 'inline-flex items-center gap-1 text-muted transition-colors hover:text-ink';

function SiteFooter() {
  const live = useLiveStatus();
  return (
    <footer className="relative overflow-hidden border-t border-line">
      <div className="mx-auto grid max-w-6xl gap-12 px-4 pb-10 pt-14 sm:px-6 md:grid-cols-12">
        <div className="md:col-span-5">
          <Brand />
          <p className="mt-4 max-w-[36ch] text-sm leading-relaxed text-muted">
            Forecasts network trouble from this tab&apos;s own requests and adapts before the
            connection drops. Local-first, so nothing you type is lost.
          </p>
          <p className="mt-5 flex items-center gap-2 text-[13px] text-faint">
            <span
              className={`h-1.5 w-1.5 rounded-full ${live ? live.dot : 'bg-faint'} ${live && ALERT_MODES.has(live.mode) ? 'animate-pulse-dot' : ''}`}
              aria-hidden
            />
            {live ? (
              <span>
                Live: {live.label} <span className="num">· {fmtMs(live.latencyMs)}</span>
              </span>
            ) : (
              <span>Live: gathering evidence</span>
            )}
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4 md:col-span-7">
          {FOOTER_COLUMNS.map((col) => (
            <div key={col.title}>
              <h2 className="text-[13px] font-medium text-ink">{col.title}</h2>
              <ul className="mt-3 space-y-2.5 text-sm">
                {col.links.map((l) => (
                  <li key={l.to}>
                    <Link to={l.to} className={FOOTER_LINK}>
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div>
            <h2 className="text-[13px] font-medium text-ink">Project</h2>
            <ul className="mt-3 space-y-2.5 text-sm">
              <li>
                <a href={REPO} target="_blank" rel="noreferrer" className={FOOTER_LINK}>
                  Source on GitHub
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </a>
              </li>
              <li>
                <a href={`${REPO}#readme`} target="_blank" rel="noreferrer" className={FOOTER_LINK}>
                  README
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                </a>
              </li>
              <li>
                <a href="#main" className={FOOTER_LINK}>
                  Back to top
                </a>
              </li>
            </ul>
          </div>
        </nav>
      </div>

      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-5 text-[13px] text-faint">
          <span>Built for SNH&apos;26 (SNH-WD-04). MIT licence.</span>
          <span>Edits save on this device first, then sync.</span>
        </div>
      </div>

      {/* Oversized wordmark, cut off by the page edge. Decorative: the brand is named above. */}
      <div className="pointer-events-none select-none overflow-hidden" aria-hidden>
        <p
          className="display translate-y-[22%] text-center font-medium leading-[0.8]"
          style={{
            fontSize: 'clamp(4.5rem, 19vw, 17rem)',
            // A solid tint faded out by a mask: the same fade as before, without gradient-clipped text.
            color: 'color-mix(in oklab, var(--mode) 35%, var(--color-line-strong))',
            maskImage: 'linear-gradient(180deg, black, transparent 85%)',
            WebkitMaskImage: 'linear-gradient(180deg, black, transparent 85%)',
          }}
        >
          WebPulse
        </p>
      </div>
    </footer>
  );
}

export default function Landing() {
  useModeColour();
  useSmoothScroll();
  const root = useRef<HTMLDivElement>(null);
  useLandingMotion(root);
  const mode = useApp((s) => s.evaluation?.mode);

  return (
    <div className="min-h-dvh overflow-x-clip">
      <header className="sticky top-0 z-20 border-b border-line/60 bg-bg/70 backdrop-blur-xl">
        <div className="relative mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link to="/welcome" aria-label="WebPulse, back to top" className="rounded-lg">
            <Brand />
          </Link>
          <nav
            aria-label="Page"
            className="absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 items-center gap-0.5 rounded-full border border-line bg-surface/70 p-1 text-[13px] lg:flex"
          >
            {NAV_LINKS.map((l) =>
              l.href.startsWith('#') ? (
                <a
                  key={l.label}
                  href={l.href}
                  className="rounded-full px-3.5 py-1.5 text-muted transition-colors hover:bg-surface-3 hover:text-ink"
                >
                  {l.label}
                </a>
              ) : (
                <Link
                  key={l.label}
                  to={l.href}
                  className="rounded-full px-3.5 py-1.5 text-muted transition-colors hover:bg-surface-3 hover:text-ink"
                >
                  {l.label}
                </Link>
              ),
            )}
          </nav>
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
        <div
          data-progress
          className="absolute inset-x-0 -bottom-px h-px origin-left bg-[var(--mode)]"
          aria-hidden
        />
      </header>

      <main id="main">
        <ContainerScroll
          offset={['start start', 'end end']}
          titleComponent={
            <div className="mb-16 px-2 md:mb-24">
              <h1
                data-split
                className="display mx-auto max-w-4xl text-4xl font-medium leading-[1.02] md:text-[4.25rem]"
              >
                <span className="block text-muted">
                  Your app should know the network is failing
                </span>
                <span className="block">before it fails.</span>
              </h1>
              <p
                data-hero-rise
                className="mx-auto mt-6 max-w-[58ch] text-base leading-relaxed text-muted md:text-lg"
              >
                WebPulse times every request, forecasts the next 15 seconds and changes how the app
                loads, syncs and caches before the connection drops. Nothing you type is lost.
              </p>
              <div data-hero-rise className="mt-8 flex flex-wrap justify-center gap-3">
                <Link to="/" className="btn btn-primary">
                  Open the dashboard
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
                <Link to="/sim" className="btn">
                  <FlaskConical className="h-4 w-4" aria-hidden />
                  Break the network
                </Link>
              </div>
              <p data-hero-rise className="mt-5 text-[13px] text-faint">
                The panel below is this tab&apos;s own live reading, not a screenshot.
              </p>
            </div>
          }
        >
          <LivePreview />
        </ContainerScroll>

        <section
          aria-labelledby="how"
          className="scroll-mt-24 mx-auto max-w-6xl px-4 pb-28 sm:px-6"
        >
          <div data-rise className="max-w-2xl">
            <h2 id="how" className="display text-3xl font-medium md:text-4xl">
              Four stages, on every request.
            </h2>
            <p className="mt-3 text-base leading-relaxed text-muted">
              The forecast is a weighted score you can read, not a trained model. The Overview page
              shows each input and how much it adds.
            </p>
          </div>
          <div>
            <ol
              data-stagger
              className="mt-10 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4"
            >
              {STEPS.map((s, i) => (
                <li key={s.title} className="relative bg-bg p-6">
                  <span
                    data-draw
                    className="absolute inset-x-0 top-0 h-px origin-left bg-[var(--mode)] opacity-70"
                    aria-hidden
                  />
                  <p className="num text-xs text-faint">{String(i + 1).padStart(2, '0')}</p>
                  <h3 className="mt-3 flex items-center gap-2 text-lg font-medium">
                    <s.icon className="h-4 w-4 text-[var(--mode)]" strokeWidth={1.75} aria-hidden />
                    {s.title}
                  </h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="where" className="mx-auto max-w-6xl px-4 pb-28 sm:px-6">
          <div data-rise>
            <ImageStreamHero
              images={STREAM_IMAGES}
              axis={56}
              className="h-[400px] rounded-[28px] sm:h-[480px] border border-line bg-bg md:h-[600px]"
            >
              {/* Fades the corridor into the panel at the top and bottom so the copy stays legible. */}
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(180deg, var(--color-bg) 6%, color-mix(in oklab, var(--color-bg) 55%, transparent) 30%, transparent 48%, transparent 72%, color-mix(in oklab, var(--color-bg) 80%, transparent) 90%, var(--color-bg))',
                }}
                aria-hidden
              />
              <div className="relative z-10 flex h-full flex-col items-center justify-between px-6 py-10 text-center md:py-14">
                <div>
                  <p className="eyebrow">Where it earns its keep</p>
                  <h2
                    id="where"
                    className="display mx-auto mt-3 max-w-2xl text-3xl font-medium leading-[1.05] md:text-5xl"
                  >
                    Built for the places
                    <span className="block text-muted">the signal drops.</span>
                  </h2>
                </div>
                <p className="mx-auto max-w-[48ch] text-sm leading-relaxed text-muted md:text-base">
                  Trains between stations, mountain roads, the last minutes of in-flight Wi-Fi.
                  WebPulse sees the slowdown coming and keeps your edits on the device until the
                  line comes back.
                </p>
              </div>
            </ImageStreamHero>
          </div>
        </section>

        <section
          aria-labelledby="results"
          className="scroll-mt-24 mx-auto max-w-6xl px-4 pb-28 sm:px-6"
        >
          <div className="grid gap-10 lg:grid-cols-12">
            <div data-rise className="lg:col-span-4">
              <h2 id="results" className="display text-3xl font-medium md:text-4xl">
                What the benchmark counted.
              </h2>
              <p className="mt-3 text-base leading-relaxed text-muted">
                Three clients, one seeded network failure, one task write every 500 ms. The queue is
                what stops the losses. The forecast is what cuts the failed requests, and it costs a
                slower confirmation.
              </p>
              <p className="mt-4 text-[13px] leading-relaxed text-faint">
                Simulated degrading-network scenario, 3 seeds. Counts shift slightly between
                re-runs.
              </p>
            </div>
            <div className="min-w-0 lg:col-span-8">
              {/* Focusable so keyboard users can scroll it when the table is wider than the screen. */}
              <div
                className="scroll-thin overflow-x-auto rounded-md focus-visible:outline-2 focus-visible:outline-accent"
                tabIndex={0}
                role="region"
                aria-label="Benchmark results table"
              >
                <table className="data-table max-sm:text-[13px]">
                  <caption className="sr-only">
                    Benchmark results, degrading-network scenario
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Measure</th>
                      <th scope="col" className="text-right">
                        Conventional<span className="max-sm:hidden"> app</span>
                      </th>
                      <th scope="col" className="text-right">
                        Queue only
                      </th>
                      <th scope="col" className="text-right text-ink">
                        WebPulse
                      </th>
                    </tr>
                  </thead>
                  <tbody data-stagger>
                    {RESULTS.map((r) => (
                      <tr key={r.label}>
                        <th scope="row" className="py-3 pr-3 text-left font-normal text-muted">
                          {r.label}
                        </th>
                        <td className="num py-3 text-right text-muted">{r.baseline}</td>
                        <td className="num py-3 text-right text-muted">{r.queue}</td>
                        <td className="num py-3 text-right font-medium text-ink">{r.webpulse}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Link
                to="/benchmark"
                data-rise
                className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"
              >
                Run it yourself in this browser
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </div>
        </section>

        <CtaPanel />
      </main>

      <SiteFooter />
    </div>
  );
}
