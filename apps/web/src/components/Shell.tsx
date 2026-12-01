import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { setAnnouncer } from '../lib/runtime';
import { applyUpdate } from '../lib/sw-client';
import { useApp } from '../stores/app';
import { fmtMs, fmtPct, MODE_STYLE, ModeBadge, SimBadge } from './ui';

const NAV = [
  { to: '/', label: 'Overview' },
  { to: '/analytics', label: 'Analytics' },
  { to: '/workspace', label: 'Workspace' },
  { to: '/sim', label: 'Sim Lab' },
  { to: '/sync', label: 'Sync Center' },
  { to: '/benchmark', label: 'Benchmark' },
  { to: '/settings', label: 'Settings' },
];

function StatusPill() {
  const evaluation = useApp((s) => s.evaluation);
  const unsettled = useApp((s) => s.sync.unsettled);
  const simulated = useApp((s) => s.simSessionId !== null);
  if (!evaluation) return <span className="text-sm text-muted">Measuring…</span>;
  const p = evaluation.prediction;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <ModeBadge mode={evaluation.mode} />
      <span className="num text-muted" title="Smoothed latency">
        {fmtMs(evaluation.features.ewmaLatencyMs)}
      </span>
      <span className="num text-muted" title="Forecast risk for the next 15 s">
        risk {p.status === 'OK' ? fmtPct(p.risk) : 'n/a'}
      </span>
      {unsettled > 0 && (
        <NavLink
          to="/sync"
          className="rounded-full bg-mode-degraded/15 px-2 py-0.5 text-xs font-semibold text-mode-degraded"
          title="Local changes waiting to sync"
        >
          {unsettled} pending
        </NavLink>
      )}
      {simulated && <SimBadge />}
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
      className={`border-b border-line px-4 py-2 text-sm ${MODE_STYLE[mode].bg} ${MODE_STYLE[mode].text}`}
      role="status"
    >
      {text}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [announcement, setAnnouncement] = useState('');
  const updateAvailable = useApp((s) => s.updateAvailable);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => setAnnouncer(setAnnouncement), []);

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-20 border-b border-line bg-bg/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <img src="/icon.svg" alt="" className="h-7 w-7" />
            <span className="text-lg font-bold tracking-tight">WebPulse</span>
          </div>
          <button
            className="btn btn-sm ml-auto lg:hidden"
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen((o) => !o)}
          >
            Menu
          </button>
          <nav
            id="main-nav"
            aria-label="Main"
            className={`${menuOpen ? 'flex' : 'hidden'} w-full flex-col gap-1 lg:flex lg:w-auto lg:flex-row`}
          >
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-surface-2 text-ink' : 'text-muted hover:text-ink'}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="lg:ml-auto">
            <StatusPill />
          </div>
        </div>
        <Banner />
        {updateAvailable && (
          <div className="flex items-center gap-3 border-b border-line bg-surface px-4 py-2 text-sm">
            A new version of WebPulse is ready.
            <button className="btn btn-sm btn-primary" onClick={() => void applyUpdate()}>
              Reload to update
            </button>
          </div>
        )}
      </header>
      <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
        {children}
      </main>
      <div className="sr-only" aria-live="polite" role="status">
        {announcement}
      </div>
    </div>
  );
}
