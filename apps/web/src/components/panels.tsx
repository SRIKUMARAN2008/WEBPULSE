import type { AdaptationPolicy } from '@webpulse/core';
import { policyFor } from '@webpulse/core';
import { useApp, type AppEvent, type EventKind } from '../stores/app';
import { fmtTime } from './ui';

const HEALTHY = policyFor('HEALTHY', null);

interface Area {
  name: string;
  value: (p: AdaptationPolicy) => string;
  adapted: (p: AdaptationPolicy) => boolean;
}

/** The seven official adaptation areas and what each is doing right now. */
const AREAS: Area[] = [
  {
    name: 'Resource loading',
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
    value: (p) => p.mediaQuality,
    adapted: (p) => p.mediaQuality !== HEALTHY.mediaQuality,
  },
  {
    name: 'Data compression',
    value: (p) => (p.compressPayloads ? 'gzip sync payloads' : 'off'),
    adapted: (p) => p.compressPayloads,
  },
  {
    name: 'Caching',
    value: (p) => p.cacheStrategy,
    adapted: (p) => p.cacheStrategy !== HEALTHY.cacheStrategy,
  },
  {
    name: 'Computation location',
    value: (p) => `search & stats on ${p.computeLocation}`,
    adapted: (p) => p.computeLocation !== HEALTHY.computeLocation,
  },
];

export function AdaptationPanel({ policy }: { policy: AdaptationPolicy }) {
  return (
    <ul className="divide-y divide-line">
      {AREAS.map((a) => {
        const adapted = a.adapted(policy);
        return (
          <li key={a.name} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="text-muted">{a.name}</span>
            <span
              className={`text-right ${adapted ? 'font-medium text-mode-degraded' : 'text-ink'}`}
            >
              {adapted && <span className="sr-only">Adapted: </span>}
              {a.value(policy)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const KIND_STYLE: Record<EventKind, string> = {
  transition: 'text-accent',
  adaptation: 'text-mode-degraded',
  sync: 'text-mode-healthy',
  prefetch: 'text-mode-stable',
  info: 'text-muted',
  warning: 'text-mode-critical',
};

export function EventList({ limit = 12, kinds }: { limit?: number; kinds?: EventKind[] }) {
  const events = useApp((s) => s.events);
  const shown: AppEvent[] = (kinds ? events.filter((e) => kinds.includes(e.kind)) : events).slice(
    0,
    limit,
  );
  if (shown.length === 0) return <p className="text-sm text-faint">No events yet.</p>;
  return (
    <ol className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1 text-sm">
      {shown.map((e) => (
        <li key={e.id} className="flex gap-3">
          <time className="num shrink-0 text-xs leading-5 text-faint">{fmtTime(e.t)}</time>
          <span
            className={`w-20 shrink-0 text-xs uppercase leading-5 tracking-wide ${KIND_STYLE[e.kind]}`}
          >
            {e.kind}
          </span>
          <span className="min-w-0 break-words">{e.message}</span>
        </li>
      ))}
    </ol>
  );
}
