import type { NetworkMode, RiskCategory } from '@webpulse/core';
import type { ReactNode } from 'react';

export const MODE_STYLE: Record<
  NetworkMode,
  { text: string; bg: string; dot: string; label: string }
> = {
  HEALTHY: {
    text: 'text-mode-healthy',
    bg: 'bg-mode-healthy/12',
    dot: 'bg-mode-healthy',
    label: 'Healthy',
  },
  STABLE: {
    text: 'text-mode-stable',
    bg: 'bg-mode-stable/12',
    dot: 'bg-mode-stable',
    label: 'Stable',
  },
  DEGRADED: {
    text: 'text-mode-degraded',
    bg: 'bg-mode-degraded/12',
    dot: 'bg-mode-degraded',
    label: 'Degraded',
  },
  CRITICAL: {
    text: 'text-mode-critical',
    bg: 'bg-mode-critical/12',
    dot: 'bg-mode-critical',
    label: 'Critical',
  },
  OFFLINE: {
    text: 'text-mode-offline',
    bg: 'bg-mode-offline/12',
    dot: 'bg-mode-offline',
    label: 'Offline',
  },
  RECOVERING: {
    text: 'text-mode-recovering',
    bg: 'bg-mode-recovering/12',
    dot: 'bg-mode-recovering',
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

export function ModeBadge({ mode, size = 'sm' }: { mode: NetworkMode; size?: 'sm' | 'lg' }) {
  const s = MODE_STYLE[mode];
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full font-semibold ${s.bg} ${s.text} ${
        size === 'lg' ? 'px-3 py-1 text-base' : 'px-2 py-0.5 text-xs'
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

export function Card({
  title,
  children,
  className = '',
  aside,
}: {
  title?: string;
  children: ReactNode;
  className?: string;
  aside?: ReactNode;
}) {
  return (
    <section className={`card ${className}`} aria-label={title}>
      {(title || aside) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h2 className="card-title">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div>
      <div className="text-xs text-muted">{label}</div>
      <div className="num text-xl font-semibold">{value}</div>
      {hint && <div className="text-xs text-faint">{hint}</div>}
    </div>
  );
}

export function SimBadge() {
  return (
    <span className="rounded border border-mode-degraded/50 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-mode-degraded">
      SIMULATED
    </span>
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
