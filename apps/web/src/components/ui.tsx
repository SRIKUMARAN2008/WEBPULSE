import type { NetworkMode, RiskCategory } from '@webpulse/core';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  GlowBloom,
  GlowStyles,
  glowColorVars,
  useGlowTracking,
} from '@/components/ui/spotlight-card';

export const MODE_STYLE: Record<
  NetworkMode,
  { text: string; bg: string; dot: string; border: string; label: string }
> = {
  HEALTHY: {
    text: 'text-mode-healthy',
    bg: 'bg-mode-healthy/12',
    dot: 'bg-mode-healthy',
    border: 'border-mode-healthy/30',
    label: 'Healthy',
  },
  STABLE: {
    text: 'text-mode-stable',
    bg: 'bg-mode-stable/12',
    dot: 'bg-mode-stable',
    border: 'border-mode-stable/30',
    label: 'Stable',
  },
  DEGRADED: {
    text: 'text-mode-degraded',
    bg: 'bg-mode-degraded/12',
    dot: 'bg-mode-degraded',
    border: 'border-mode-degraded/30',
    label: 'Degraded',
  },
  CRITICAL: {
    text: 'text-mode-critical',
    bg: 'bg-mode-critical/12',
    dot: 'bg-mode-critical',
    border: 'border-mode-critical/30',
    label: 'Critical',
  },
  OFFLINE: {
    text: 'text-mode-offline',
    bg: 'bg-mode-offline/12',
    dot: 'bg-mode-offline',
    border: 'border-mode-offline/30',
    label: 'Offline',
  },
  RECOVERING: {
    text: 'text-mode-recovering',
    bg: 'bg-mode-recovering/12',
    dot: 'bg-mode-recovering',
    border: 'border-mode-recovering/30',
    label: 'Recovering',
  },
};

export const MODE_HEX: Record<NetworkMode, string> = {
  HEALTHY: '#34d399',
  STABLE: '#38bdf8',
  DEGRADED: '#fbbf24',
  CRITICAL: '#fb7185',
  OFFLINE: '#f43f5e',
  RECOVERING: '#a78bfa',
};

export const RISK_STYLE: Record<RiskCategory, string> = {
  low: 'text-mode-healthy',
  elevated: 'text-mode-degraded',
  high: 'text-mode-critical',
  severe: 'text-mode-offline',
};

export const RISK_HEX: Record<RiskCategory, string> = {
  low: MODE_HEX.HEALTHY,
  elevated: MODE_HEX.DEGRADED,
  high: MODE_HEX.CRITICAL,
  severe: MODE_HEX.OFFLINE,
};

export function ModeBadge({ mode, size = 'sm' }: { mode: NetworkMode; size?: 'sm' | 'lg' }) {
  const s = MODE_STYLE[mode];
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border font-medium ${s.bg} ${s.text} ${s.border} ${
        size === 'lg' ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-xs'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot} animate-pulse-dot`} aria-hidden />
      {s.label}
    </span>
  );
}

/** Cards glow in the live network-mode colour, so the dashboard is graded by the current mode. */
const GLOW_MODE = glowColorVars('mode');

/** Moves the card's spotlight to the pointer. */
function spotlight(e: PointerEvent<HTMLElement>) {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  el.style.setProperty('--spot-x', `${e.clientX - r.left}px`);
  el.style.setProperty('--spot-y', `${e.clientY - r.top}px`);
}

export function Card({
  title,
  icon: Icon,
  children,
  className = '',
  aside,
  description,
}: {
  title?: string;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
  aside?: ReactNode;
  description?: ReactNode;
}) {
  const glowRef = useRef<HTMLElement>(null);
  useGlowTracking(glowRef);
  return (
    <section
      ref={glowRef}
      data-glow
      style={GLOW_MODE}
      className={`card ${className}`}
      aria-label={title}
      onPointerMove={spotlight}
    >
      <GlowStyles />
      <GlowBloom />
      {(title || aside) && (
        <div className="mb-4 flex min-h-7 items-center justify-between gap-3">
          {title && (
            <h2 className="card-title flex items-center gap-2">
              {Icon && <Icon className="h-3.5 w-3.5 text-faint" strokeWidth={1.75} aria-hidden />}
              {title}
            </h2>
          )}
          {aside}
        </div>
      )}
      {description && <p className="-mt-2 mb-4 text-sm text-muted">{description}</p>}
      {children}
    </section>
  );
}

/** Page title block at the top of every route. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 animate-rise">
        <p className="eyebrow">{eyebrow}</p>
        <h1 className="display mt-1.5 text-3xl font-semibold leading-none sm:text-4xl">{title}</h1>
        {description && <p className="mt-2.5 max-w-2xl text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: string;
}) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted">{label}</div>
      <div className={`num mt-1 text-xl font-medium tracking-tight ${tone ?? ''}`}>{value}</div>
      {hint && <div className="mt-0.5 truncate text-xs text-faint">{hint}</div>}
    </div>
  );
}

/** A labelled figure for summary strips: big mono number, small caption. */
export function Metric({
  label,
  value,
  tone = '',
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  tone?: string;
  icon?: LucideIcon;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-line bg-bg/40 px-3.5 py-3">
      {Icon && (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-surface-2">
          <Icon className={`h-4 w-4 ${tone || 'text-muted'}`} strokeWidth={1.75} aria-hidden />
        </span>
      )}
      <div className="min-w-0">
        <div className={`num text-lg font-medium leading-tight ${tone}`}>{value}</div>
        <div className="truncate text-xs text-muted">{label}</div>
      </div>
    </div>
  );
}

export function SimBadge() {
  return (
    <span className="chip border-mode-degraded/40 bg-mode-degraded/10 font-mono text-[10px] font-semibold tracking-[0.12em] text-mode-degraded">
      SIMULATED
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line px-4 py-8 text-center">
      <span className="grid h-10 w-10 place-items-center rounded-xl border border-line bg-surface-2">
        <Icon className="h-5 w-5 text-faint" strokeWidth={1.5} aria-hidden />
      </span>
      <p className="mt-3 text-sm font-medium">{title}</p>
      {children && <p className="mt-1 max-w-xs text-xs text-muted">{children}</p>}
    </div>
  );
}

export function ProgressBar({ value, tone = 'bg-accent' }: { value: number; tone?: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-line">
      <div
        className={`h-full rounded-full ${tone} transition-[width] duration-500 ease-out`}
        style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }}
      />
    </div>
  );
}

export const fmtMs = (v: number | null | undefined): string =>
  v === null || v === undefined ? '—' : `${Math.round(v)} ms`;

export const fmtPct = (v: number | null | undefined): string =>
  v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`;

export function fmtAgo(t: number | null, now = Date.now()): string {
  if (t === null) return 'never';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

export const fmtTime = (t: number): string =>
  new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

const reducedMotion = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A number that eases to each new value instead of jumping, so live readings read as a signal
 * rather than flicker. Renders `fallback` for null.
 */
export function AnimatedNumber({
  value,
  format = (v) => String(Math.round(v)),
  fallback = '—',
  duration = 450,
}: {
  value: number | null;
  format?: (v: number) => string;
  fallback?: string;
  duration?: number;
}) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (value === null || from.current === null || reducedMotion()) {
      from.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = a + (value - a) * eased;
      from.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{shown === null ? fallback : format(shown)}</>;
}
