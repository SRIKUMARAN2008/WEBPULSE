import type { NetworkMode } from '@webpulse/core';
import {
  ArrowLeftRight,
  ChartSpline,
  FlaskConical,
  Gauge,
  Info,
  LayoutDashboard,
  ListTodo,
  Menu,
  Search,
  Settings2,
  Volume2,
  VolumeX,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { setAnnouncer } from '../lib/runtime';
import { playSfx, setMuted, useSound } from '../lib/sound';
import { applyUpdate } from '../lib/sw-client';
import { useApp } from '../stores/app';
import { CommandPalette, MOD_KEY, useCommandPalette } from './CommandPalette';
import { Toaster } from './toast';
import { AnimatedNumber, fmtAgo, MODE_HEX, MODE_STYLE, ModeBadge, SimBadge } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Monitor',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/analytics', label: 'Analytics', icon: ChartSpline },
    ],
  },
  {
    label: 'Work',
    items: [
      { to: '/workspace', label: 'Workspace', icon: ListTodo },
      { to: '/sync', label: 'Sync Center', icon: ArrowLeftRight },
    ],
  },
  {
    label: 'Lab',
    items: [
      { to: '/sim', label: 'Sim Lab', icon: FlaskConical },
      { to: '/benchmark', label: 'Benchmark', icon: Gauge },
    ],
  },
  {
    label: 'System',
    items: [
      { to: '/settings', label: 'Settings', icon: Settings2 },
      { to: '/welcome', label: 'About WebPulse', icon: Info },
    ],
  },
];

const ALL_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

/* ---------------------------------------------------------------- heartbeat trace */

/** One 120 × 28 tile of the trace per mode; the strip repeats it and scrolls it. */
const BEAT: Record<NetworkMode, string> = {
  HEALTHY: 'M0 18 H44 q4 -5 8 0 H60 l3 3 l5 -17 l5 21 l3 -7 H88 q6 -6 12 0 H120',
  STABLE: 'M0 18 H44 q4 -4 8 0 H60 l3 3 l5 -14 l5 18 l3 -7 H88 q6 -5 12 0 H120',
  DEGRADED: 'M0 18 H30 l3 -2 l3 2 H52 l3 3 l4 -10 l4 12 l3 -5 H70 l3 -3 l3 3 H96 q5 -4 10 0 H120',
  CRITICAL: 'M0 18 H22 l3 4 l4 -20 l4 24 l3 -8 H52 l3 3 l4 -18 l4 21 l3 -6 H92 l3 -6 l3 6 H120',
  OFFLINE: 'M0 18 H120',
  RECOVERING: 'M0 18 H40 q4 -3 8 0 H58 l3 2 l5 -11 l5 14 l3 -5 H90 q5 -4 10 0 H120',
};

const BEAT_SECONDS: Record<NetworkMode, number> = {
  HEALTHY: 2.6,
  STABLE: 2.2,
  DEGRADED: 1.4,
  CRITICAL: 0.75,
  OFFLINE: 0,
  RECOVERING: 1.8,
};

/** The beat tile as an SVG mask; the visible colour comes from --mode behind it. */
const beatMask = (d: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='120' height='28'><path d='${d}' fill='none' stroke='black' stroke-width='1.5' stroke-linejoin='round' stroke-linecap='round'/></svg>`,
  )}")`;

/**
 * The signature: a live ECG trace under the header, coloured by the network mode and beating
 * faster as the network gets worse. Flatlines when offline. Pure CSS masks, so nothing in it
 * is wider than the viewport.
 */
function Heartbeat({ mode }: { mode: NetworkMode | undefined }) {
  const m = mode ?? 'STABLE';
  const mask = beatMask(BEAT[m]);
  const fade = 'linear-gradient(90deg, transparent, #000 10%, #000 90%, transparent)';
  return (
    <div
      className="pointer-events-none h-7"
      aria-hidden
      style={{ maskImage: fade, WebkitMaskImage: fade }}
    >
      <div className="h-full">
        <div
          className={`h-full ${BEAT_SECONDS[m] ? 'pulse-track' : ''}`}
          style={{
            background: 'var(--mode)',
            transition: 'background-color 0.6s',
            maskImage: mask,
            WebkitMaskImage: mask,
            maskRepeat: 'repeat-x',
            WebkitMaskRepeat: 'repeat-x',
            maskSize: '120px 28px',
            WebkitMaskSize: '120px 28px',
            ['--beat' as string]: `${BEAT_SECONDS[m]}s`,
          }}
        />
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- header pieces */

function StatusPill() {
  const evaluation = useApp((s) => s.evaluation);
  const unsettled = useApp((s) => s.sync.unsettled);
  const simulated = useApp((s) => s.simSessionId !== null);
  if (!evaluation)
    return (
      <span className="flex items-center gap-2 text-sm text-muted">
        <span className="h-1.5 w-1.5 rounded-full bg-faint" aria-hidden />
        Measuring…
      </span>
    );
  const p = evaluation.prediction;
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5 text-sm">
      <span className="num hidden text-xs text-muted sm:inline" title="Smoothed latency">
        <span className="text-faint">lat </span>
        <AnimatedNumber
          value={evaluation.features.ewmaLatencyMs}
          format={(v) => `${Math.round(v)} ms`}
        />
      </span>
      <span
        className="num hidden text-xs text-muted sm:inline"
        title="Forecast risk for the next 15 s"
      >
        <span className="text-faint">risk </span>
        {p.status === 'OK' ? (
          <AnimatedNumber value={p.risk} format={(v) => `${Math.round(v * 100)}%`} />
        ) : (
          'n/a'
        )}
      </span>
      {unsettled > 0 && (
        <NavLink
          to="/sync"
          className="chip fx-pop border-mode-degraded/40 bg-mode-degraded/10 text-mode-degraded hover:bg-mode-degraded/20"
          title="Local changes waiting to sync"
        >
          {unsettled} pending
        </NavLink>
      )}
      {simulated && <SimBadge />}
      {/* Keyed on the mode so each change pops the new badge in. */}
      <span key={evaluation.mode} className="fx-pop">
        <ModeBadge mode={evaluation.mode} />
      </span>
    </div>
  );
}

function Banner() {
  const mode = useApp((s) => s.evaluation?.mode);
  const unsettled = useApp((s) => s.sync.unsettled);
  if (mode !== 'CRITICAL' && mode !== 'OFFLINE' && mode !== 'RECOVERING') return null;
  const text =
    mode === 'OFFLINE'
      ? `You're offline. Keep working: changes are saved on this device${unsettled ? ` (${unsettled} waiting)` : ''} and sync when the network returns.`
      : mode === 'CRITICAL'
        ? 'The network is failing. WebPulse has switched to offline-first: changes save locally and only essential requests go out.'
        : `Connection is back. Validating it, then syncing ${unsettled} queued change(s) in small batches.`;
  return (
    <div
      className={`flex items-center gap-2.5 border-t px-4 py-2 text-sm sm:px-6 ${mode === 'RECOVERING' ? 'fx-sweep' : ''} ${MODE_STYLE[mode].border} ${MODE_STYLE[mode].bg} ${MODE_STYLE[mode].text}`}
      role="status"
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${MODE_STYLE[mode].dot} animate-pulse-dot`}
        aria-hidden
      />
      {text}
    </div>
  );
}

/* ---------------------------------------------------------------- sidebar */

/**
 * Offered when a new deploy's service worker is waiting. Without it a returning visitor keeps the
 * cached build until every tab closes, so it is shown on the landing page as well as in the shell.
 */
export function UpdateNotice({ className = '' }: { className?: string }) {
  const updateAvailable = useApp((s) => s.updateAvailable);
  if (!updateAvailable) return null;
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-3 border-t border-line bg-accent/10 px-4 py-2 text-sm sm:px-6 ${className}`}
    >
      A new version of WebPulse is ready.
      <button className="btn btn-sm btn-primary" onClick={() => void applyUpdate()}>
        Reload to update
      </button>
    </div>
  );
}

export function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="relative grid h-8 w-8 place-items-center rounded-lg border border-line-strong bg-surface-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]">
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" aria-hidden>
          <path
            d="M2 13h4l2-5 3.5 10 2.5-7 1.5 2H22"
            fill="none"
            stroke="var(--mode)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ transition: 'stroke 0.6s' }}
          />
        </svg>
      </span>
      <span className="display text-[19px] font-medium">WebPulse</span>
    </div>
  );
}

function DeviceCard() {
  const unsettled = useApp((s) => s.sync.unsettled);
  const lastSuccessAt = useApp((s) => s.sync.lastSuccessAt);
  const browserOnline = useApp((s) => s.browserOnline);
  // The browser can report a connection while every request still fails (server down, captive
  // portal). Show what the app sees, so this card never says "online" beside an Offline header.
  const online = useApp((s) => s.browserOnline && s.evaluation?.mode !== 'OFFLINE');
  const offlineReady = useApp((s) => s.offlineReady);
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="rounded-xl border border-line bg-bg/50 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span className="text-muted">This device</span>
        <span className={online ? 'text-mode-healthy' : 'text-mode-offline'}>
          {online ? 'online' : browserOnline ? 'server unreachable' : 'offline'}
        </span>
      </div>
      <div className="mt-2 flex items-baseline justify-between">
        <span className="num text-base text-ink">{unsettled}</span>
        <span className="text-faint">waiting to sync</span>
      </div>
      <div className="mt-1 text-faint">last sync {fmtAgo(lastSuccessAt)}</div>
      <div
        className="mt-2.5 flex items-center gap-1.5 border-t border-line pt-2.5 text-faint"
        title={
          offlineReady
            ? 'The app shell is cached: WebPulse opens with no network.'
            : 'Caching the app shell so it can open offline…'
        }
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${offlineReady ? 'bg-mode-healthy' : 'bg-faint'}`}
          aria-hidden
        />
        {offlineReady ? 'Opens offline' : 'Preparing offline copy…'}
      </div>
    </div>
  );
}

function Sidebar({ open, onNavigate }: { open: boolean; onNavigate: () => void }) {
  const conflicts = useApp((s) => s.sync.counts.conflict + s.sync.counts.failed);
  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={onNavigate}
          aria-hidden
        />
      )}
      <aside
        className={`${open ? 'flex' : 'hidden'} fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] flex-col border-r border-line bg-surface/95 backdrop-blur-xl lg:sticky lg:top-0 lg:bottom-auto lg:z-auto lg:flex lg:h-dvh lg:w-60 lg:bg-transparent lg:backdrop-blur-none`}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Brand />
          <button
            className="btn btn-ghost btn-sm lg:hidden"
            onClick={onNavigate}
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <nav
          id="main-nav"
          aria-label="Main"
          className="scroll-thin flex-1 overflow-y-auto px-3 pb-4"
        >
          {NAV_GROUPS.map((g) => (
            <div key={g.label} className="mt-4 first:mt-1">
              <div className="eyebrow px-2.5 pb-1.5">{g.label}</div>
              <ul className="space-y-0.5">
                {g.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={onNavigate}
                      className={({ isActive }) =>
                        `group relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors ${
                          isActive
                            ? 'bg-surface-3 text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]'
                            : 'text-muted hover:bg-surface-2 hover:text-ink'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <span
                              className="absolute inset-y-2 -left-3 w-0.5 rounded-r bg-[var(--mode)]"
                              aria-hidden
                            />
                          )}
                          <item.icon
                            className={`h-4 w-4 ${isActive ? 'text-ink' : 'text-faint group-hover:text-muted'}`}
                            strokeWidth={1.75}
                            aria-hidden
                          />
                          {item.label}
                          {item.to === '/sync' && conflicts > 0 && (
                            <span className="num ml-auto rounded-full bg-mode-critical/15 px-1.5 text-[11px] text-mode-critical">
                              {conflicts}
                              <span className="sr-only"> need attention</span>
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="p-3">
          <DeviceCard />
        </div>
      </aside>
    </>
  );
}

/* ---------------------------------------------------------------- sound */

const BAD_MODES = new Set<NetworkMode>(['CRITICAL', 'OFFLINE']);

function SoundToggle() {
  const muted = useSound((s) => s.muted);
  return (
    <button
      className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface/60 text-faint transition-colors hover:border-line-strong hover:text-muted"
      onClick={() => {
        if (!muted) playSfx('toggleOff');
        setMuted(!muted);
      }}
      aria-pressed={!muted}
      aria-label={muted ? 'Turn sound on' : 'Mute sound'}
      title={muted ? 'Sound off' : 'Sound on'}
    >
      {muted ? (
        <VolumeX className="h-4 w-4" aria-hidden />
      ) : (
        <Volume2 className="h-4 w-4" aria-hidden />
      )}
    </button>
  );
}

/** Sound cues for navigation, the command palette, and network-mode changes. */
function useShellSounds(pathname: string, mode: NetworkMode | undefined, paletteOpen: boolean) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    playSfx('nav');
  }, [pathname]);

  const prevPalette = useRef(paletteOpen);
  useEffect(() => {
    if (paletteOpen !== prevPalette.current) playSfx(paletteOpen ? 'open' : 'close');
    prevPalette.current = paletteOpen;
  }, [paletteOpen]);

  const prevMode = useRef(mode);
  useEffect(() => {
    const prev = prevMode.current;
    prevMode.current = mode;
    if (!prev || !mode || prev === mode) return;
    if (BAD_MODES.has(mode) && !BAD_MODES.has(prev)) playSfx('alert');
    else if (mode === 'DEGRADED' && (prev === 'HEALTHY' || prev === 'STABLE')) playSfx('warning');
    else if ((mode === 'HEALTHY' || mode === 'STABLE') && prev !== 'HEALTHY' && prev !== 'STABLE')
      playSfx('recover');
  }, [mode]);
}

/* ---------------------------------------------------------------- shell */

export function Shell({ children }: { children: ReactNode }) {
  const [announcement, setAnnouncement] = useState('');
  const mode = useApp((s) => s.evaluation?.mode);
  const [menuOpen, setMenuOpen] = useState(false);
  const palette = useCommandPalette();
  const { pathname } = useLocation();
  const current = ALL_ITEMS.find((i) =>
    i.to === '/' ? pathname === '/' : pathname.startsWith(i.to),
  );

  useEffect(() => setAnnouncer(setAnnouncement), []);
  useShellSounds(pathname, mode, palette.open);

  useEffect(() => {
    document.documentElement.style.setProperty('--mode', MODE_HEX[mode ?? 'STABLE']);
  }, [mode]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="relative flex min-h-dvh">
      {/* A faint dot grid, like graph paper under an instrument. The mode colour stays in the data. */}
      <div className="pointer-events-none fixed inset-0 -z-10 bg-dots" aria-hidden />

      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-surface-3 focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      <Sidebar open={menuOpen} onNavigate={() => setMenuOpen(false)} />

      <div className="flex min-w-0 flex-1 flex-col lg:border-l lg:border-line">
        <header className="sticky top-0 z-20 border-b border-line bg-bg/75 backdrop-blur-xl">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <button
              className="btn btn-sm lg:hidden"
              aria-expanded={menuOpen}
              aria-controls="main-nav"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Menu className="h-4 w-4" aria-hidden />
              Menu
            </button>
            <div className="hidden min-w-0 items-center gap-2 text-sm sm:flex">
              <span className="text-faint">WebPulse</span>
              <span className="text-line-strong" aria-hidden>
                /
              </span>
              <span className="truncate text-ink">{current?.label ?? 'Not found'}</span>
            </div>
            <button
              className="group ml-auto flex h-9 items-center gap-2.5 rounded-lg border border-line bg-surface/60 px-2.5 text-sm text-faint transition-colors hover:border-line-strong hover:text-muted md:ml-6 md:w-64 xl:w-80"
              onClick={() => palette.setOpen(true)}
              aria-keyshortcuts="Control+K Meta+K"
            >
              <Search className="h-4 w-4 shrink-0" aria-hidden />
              <span className="sr-only md:not-sr-only">Search or run a command…</span>
              <kbd className="kbd ml-auto hidden md:inline" aria-hidden>
                {MOD_KEY} K
              </kbd>
            </button>
            <div className="flex items-center gap-2 md:ml-auto">
              <SoundToggle />
              <StatusPill />
            </div>
          </div>
          <Heartbeat mode={mode} />
          <Banner />
          <UpdateNotice />
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-7 sm:px-6 lg:px-8">
          {children}
        </main>
        <footer className="border-t border-line px-4 py-4 text-xs text-faint sm:px-6 lg:px-8">
          WebPulse · predictive, network-aware workspace · SNH&apos;26
        </footer>
      </div>
      <div className="sr-only" aria-live="polite" role="status">
        {announcement}
      </div>
      <CommandPalette open={palette.open} onClose={() => palette.setOpen(false)} />
      <Toaster />
    </div>
  );
}
