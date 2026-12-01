import type { AdaptationPolicy } from '@webpulse/core';
import { policyFor } from '@webpulse/core';
import {
  Cpu,
  Database,
  FileArchive,
  Image,
  Network,
  RefreshCw,
  Server,
  type LucideIcon,
} from 'lucide-react';
import { useApp, type AppEvent, type EventKind } from '../stores/app';
import { fmtTime } from './ui';

const HEALTHY = policyFor('HEALTHY', null);

interface Area {
  name: string;
  icon: LucideIcon;
  value: (p: AdaptationPolicy) => string;
  adapted: (p: AdaptationPolicy) => boolean;
}

/** The seven official adaptation areas and what each is doing right now. */
const AREAS: Area[] = [
  {
    name: 'Resource loading',
    icon: Network,
    value: (p) =>
      [
        p.prefetch ? 'prefetching caches' : 'on demand',
        p.pauseSecondaryPanels ? 'secondary panels paused' : null,
      ]
        .filter(Boolean)
        .join(' · '),
    adapted: (p) => p.prefetch || p.pauseSecondaryPanels,
  },
  {
    name: 'API calls',
    icon: Server,
    value: (p) =>
      p.essentialRequestsOnly
        ? 'essential only'
        : p.allowBackgroundRequests
          ? 'all priorities'
          : 'background deferred',
    adapted: (p) => p.essentialRequestsOnly || !p.allowBackgroundRequests,
  },
  {
    name: 'Sync frequency',
    icon: RefreshCw,
    value: (p) =>
      p.syncPaused
        ? 'paused (queued locally)'
        : `every ${p.syncIntervalMs / 1000} s · batch ${p.syncBatchSize}`,
    adapted: (p) =>
      p.syncPaused ||
      p.syncIntervalMs !== HEALTHY.syncIntervalMs ||
      p.syncBatchSize !== HEALTHY.syncBatchSize,
  },
  {
    name: 'Media quality',
    icon: Image,
    value: (p) => p.mediaQuality,
    adapted: (p) => p.mediaQuality !== HEALTHY.mediaQuality,
  },
  {
    name: 'Data compression',
    icon: FileArchive,
    value: (p) => (p.compressPayloads ? 'gzip sync payloads' : 'off'),
    adapted: (p) => p.compressPayloads,
  },
  {
    name: 'Caching',
    icon: Database,
    value: (p) => p.cacheStrategy,
    adapted: (p) => p.cacheStrategy !== HEALTHY.cacheStrategy,
  },
  {
    name: 'Computation location',
    icon: Cpu,
    value: (p) => `search & stats on ${p.computeLocation}`,
    adapted: (p) => p.computeLocation !== HEALTHY.computeLocation,
  },
];

export function AdaptationPanel({ policy }: { policy: AdaptationPolicy }) {
  const count = AREAS.filter((a) => a.adapted(policy)).length;
  return (
    <div>
      <p className="mb-3 text-xs text-muted">
        <span className="num text-ink">{count}</span> of {AREAS.length} areas adapted right now
      </p>
      <ul className="space-y-1">
        {AREAS.map((a) => {
          const adapted = a.adapted(policy);
          return (
            <li
              key={a.name}
              className={`flex items-center gap-3 rounded-lg border px-2.5 py-2 text-sm transition-colors ${
                adapted ? 'border-mode-degraded/25 bg-mode-degraded/[0.06]' : 'border-transparent'
              }`}
            >
              <a.icon
                className={`h-4 w-4 shrink-0 ${adapted ? 'text-mode-degraded' : 'text-faint'}`}
                strokeWidth={1.75}
                aria-hidden
              />
              <span className="min-w-0 flex-1 text-muted">{a.name}</span>
              <span
                className={`min-w-0 text-right text-xs ${adapted ? 'font-medium text-mode-degraded' : 'text-ink'}`}
              >
                {adapted && <span className="sr-only">Adapted: </span>}
                {a.value(policy)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const KIND_STYLE: Record<EventKind, { text: string; dot: string }> = {
  transition: { text: 'text-accent', dot: 'bg-accent' },
  adaptation: { text: 'text-mode-degraded', dot: 'bg-mode-degraded' },
  sync: { text: 'text-mode-healthy', dot: 'bg-mode-healthy' },
  prefetch: { text: 'text-mode-stable', dot: 'bg-mode-stable' },
  info: { text: 'text-muted', dot: 'bg-faint' },
  warning: { text: 'text-mode-critical', dot: 'bg-mode-critical' },
};

export function EventList({ limit = 12, kinds }: { limit?: number; kinds?: EventKind[] }) {
  const events = useApp((s) => s.events);
  const shown: AppEvent[] = (kinds ? events.filter((e) => kinds.includes(e.kind)) : events).slice(
    0,
    limit,
  );
  if (shown.length === 0)
    return (
      <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-faint">
        No events yet.
      </p>
    );
  return (
    <ol className="scroll-thin relative max-h-[28rem] overflow-y-auto pr-1 text-sm">
      <span className="absolute bottom-2 left-[5px] top-2 w-px bg-line" aria-hidden />
      {shown.map((e) => (
        <li key={e.id} className="relative flex gap-3 py-1.5 pl-5">
          <span
            className={`absolute left-0.5 top-[13px] h-[7px] w-[7px] rounded-full ring-4 ring-surface ${KIND_STYLE[e.kind].dot}`}
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span
                className={`font-mono text-[10.5px] uppercase tracking-[0.12em] ${KIND_STYLE[e.kind].text}`}
              >
                {e.kind}
              </span>
              <time className="num ml-auto shrink-0 text-[11px] text-faint">{fmtTime(e.t)}</time>
            </div>
            <p className="break-words text-[13px] leading-snug text-ink/90">{e.message}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}
