import { lazy, Suspense } from 'react';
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
import { EVENT_ROW_CLASS, EventRowBody } from './event-row';

const AnimatedEventRows = lazy(() => import('./event-list-animated'));

const HEALTHY = policyFor('HEALTHY', null);

interface Area {
  name: string;
  icon: LucideIcon;
  /** `queued`: non-critical requests the transport is holding for a better policy. */
  value: (p: AdaptationPolicy, queued: number) => string;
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
    value: (p, queued) =>
      [
        p.essentialRequestsOnly
          ? 'essential only'
          : p.allowBackgroundRequests
            ? 'all priorities'
            : 'background deferred',
        queued > 0 ? `${queued} queued` : null,
      ]
        .filter(Boolean)
        .join(' · '),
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
  const queued = useApp((s) => s.queuedRequests.length);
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
                {a.value(policy, queued)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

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
    <div className="scroll-thin relative max-h-[28rem] overflow-y-auto pr-1 text-sm">
      <span className="absolute bottom-2 left-[5px] top-2 w-px bg-line" aria-hidden />
      <Suspense
        fallback={
          <ol>
            {shown.map((e) => (
              <li key={e.id} className={EVENT_ROW_CLASS}>
                <EventRowBody e={e} />
              </li>
            ))}
          </ol>
        }
      >
        <AnimatedEventRows events={shown} />
      </Suspense>
    </div>
  );
}
