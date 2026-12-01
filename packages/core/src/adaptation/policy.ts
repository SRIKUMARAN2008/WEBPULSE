import type { AdaptationPolicy, NetworkMode, Prediction } from '../types.js';

export interface PolicyOptions {
  /** Forecast risk at or above which caches are warmed even in HEALTHY/STABLE. */
  prefetchRisk: number;
}

export const DEFAULT_POLICY_OPTIONS: PolicyOptions = { prefetchRisk: 0.4 };

type BasePolicy = Omit<AdaptationPolicy, 'mode' | 'notes'>;

const BASE: Record<NetworkMode, BasePolicy> = {
  HEALTHY: {
    prefetch: false,
    pauseSecondaryPanels: false,
    allowBackgroundRequests: true,
    essentialRequestsOnly: false,
    syncIntervalMs: 3_000,
    syncBatchSize: 50,
    syncPaused: false,
    mediaQuality: 'high',
    compressPayloads: false,
    cacheStrategy: 'stale-while-revalidate',
    computeLocation: 'server',
    probeIntervalMs: 5_000,
  },
  STABLE: {
    prefetch: false,
    pauseSecondaryPanels: false,
    allowBackgroundRequests: true,
    essentialRequestsOnly: false,
    syncIntervalMs: 3_000,
    syncBatchSize: 50,
    syncPaused: false,
    mediaQuality: 'high',
    compressPayloads: false,
    cacheStrategy: 'stale-while-revalidate',
    computeLocation: 'server',
    probeIntervalMs: 2_500,
  },
  DEGRADED: {
    prefetch: true,
    pauseSecondaryPanels: false,
    allowBackgroundRequests: false,
    essentialRequestsOnly: false,
    syncIntervalMs: 10_000,
    syncBatchSize: 20,
    syncPaused: false,
    mediaQuality: 'med',
    compressPayloads: true,
    cacheStrategy: 'cache-first',
    computeLocation: 'local',
    probeIntervalMs: 2_000,
  },
  CRITICAL: {
    prefetch: true,
    pauseSecondaryPanels: true,
    allowBackgroundRequests: false,
    essentialRequestsOnly: true,
    syncIntervalMs: 20_000,
    syncBatchSize: 5,
    syncPaused: false,
    mediaQuality: 'low',
    compressPayloads: true,
    cacheStrategy: 'cache-first',
    computeLocation: 'local',
    probeIntervalMs: 2_000,
  },
  OFFLINE: {
    prefetch: false,
    pauseSecondaryPanels: true,
    allowBackgroundRequests: false,
    essentialRequestsOnly: true,
    syncIntervalMs: 0,
    syncBatchSize: 0,
    syncPaused: true,
    mediaQuality: 'low',
    compressPayloads: true,
    cacheStrategy: 'cache-first',
    computeLocation: 'local',
    probeIntervalMs: 2_000,
  },
  RECOVERING: {
    prefetch: false,
    pauseSecondaryPanels: true,
    allowBackgroundRequests: false,
    essentialRequestsOnly: false,
    syncIntervalMs: 2_000,
    syncBatchSize: 5,
    syncPaused: false,
    mediaQuality: 'med',
    compressPayloads: true,
    cacheStrategy: 'cache-first',
    computeLocation: 'local',
    probeIntervalMs: 1_000,
  },
};

function describe(p: BasePolicy): string[] {
  const h = BASE.HEALTHY;
  const notes: string[] = [];
  if (p.prefetch) notes.push('Prefetching routes and workspace data into the cache');
  if (p.pauseSecondaryPanels) notes.push('Secondary panels paused');
  if (p.essentialRequestsOnly) notes.push('Only essential requests are sent');
  else if (!p.allowBackgroundRequests) notes.push('Background requests deferred');
  if (p.syncPaused) notes.push('Sync paused; writes are queued locally');
  else if (p.syncIntervalMs !== h.syncIntervalMs || p.syncBatchSize !== h.syncBatchSize) {
    notes.push(`Sync every ${p.syncIntervalMs / 1000} s in batches of ${p.syncBatchSize}`);
  }
  if (p.mediaQuality !== h.mediaQuality) notes.push(`Media quality: ${p.mediaQuality}`);
  if (p.compressPayloads) notes.push('Sync payloads gzip-compressed');
  if (p.cacheStrategy !== h.cacheStrategy) notes.push(`Caching: ${p.cacheStrategy}`);
  if (p.computeLocation !== h.computeLocation) notes.push('Search and stats computed locally');
  if (p.probeIntervalMs !== h.probeIntervalMs) {
    notes.push(`Probing every ${p.probeIntervalMs / 1000} s`);
  }
  return notes;
}

/** Maps the current mode (and forecast) to concrete behaviour in every adaptation area. */
export function policyFor(
  mode: NetworkMode,
  prediction: Prediction | null,
  options: PolicyOptions = DEFAULT_POLICY_OPTIONS,
): AdaptationPolicy {
  const base: BasePolicy = { ...BASE[mode] };
  const risky =
    prediction !== null && prediction.status === 'OK' && prediction.risk >= options.prefetchRisk;
  if (risky && (mode === 'HEALTHY' || mode === 'STABLE')) base.prefetch = true;
  return { mode, ...base, notes: describe(base) };
}
