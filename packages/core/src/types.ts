/** One observed network interaction: a real API request or an adaptive probe. */
export interface Sample {
  /** Wall-clock time the request finished (ms since epoch). */
  t: number;
  /** Round-trip time in ms. Present for successes; may be present for failures (time to failure). */
  latencyMs: number | null;
  /** True when the request completed with a 2xx/3xx response. */
  ok: boolean;
  /** True when the client aborted the request because it exceeded its timeout. */
  timeout: boolean;
  /** Where the sample came from. */
  kind: 'probe' | 'api';
  /** HTTP status, if a response arrived. */
  status?: number;
  /** True when the sample was taken while a simulation session was active. */
  simulated?: boolean;
}

export const NETWORK_MODES = [
  'HEALTHY',
  'STABLE',
  'DEGRADED',
  'CRITICAL',
  'OFFLINE',
  'RECOVERING',
] as const;
export type NetworkMode = (typeof NETWORK_MODES)[number];

/** Modes produced by window classification. RECOVERING is only entered by the state machine. */
export type ObservedMode = Exclude<NetworkMode, 'RECOVERING'>;

export const SEVERITY: Record<ObservedMode, number> = {
  HEALTHY: 0,
  STABLE: 1,
  DEGRADED: 2,
  CRITICAL: 3,
  OFFLINE: 4,
};

export interface Features {
  /** Time the features were computed for. */
  t: number;
  shortCount: number;
  longCount: number;
  /** EWMA of successful latencies in the short window (ms), null when there are no successes. */
  ewmaLatencyMs: number | null;
  /** Median successful latency in the short window (ms). */
  p50LatencyMs: number | null;
  /** Least-squares slope of successful latency over the long window (ms per second). */
  latencySlopeMsPerS: number | null;
  /** Population standard deviation of successful latencies in the short window (ms). */
  jitterMs: number | null;
  failureRateShort: number;
  failureRateLong: number;
  /** failureRateShort - failureRateLong: positive when failures are increasing. */
  failureRateDelta: number;
  timeoutRateShort: number;
  /** Number of failures at the end of the history with no success after them. */
  consecutiveFailures: number;
  /** Age of the newest sample (ms), null when there are none. */
  lastSampleAgeMs: number | null;
}

export type RiskCategory = 'low' | 'elevated' | 'high' | 'severe';

export interface Contributor {
  feature: string;
  /** Normalised input, in [-1, 1] (most features are in [0, 1]). */
  value: number;
  weight: number;
  /** weight * value: this feature's share of the logit. */
  contribution: number;
}

export interface PredictionOk {
  status: 'OK';
  t: number;
  horizonS: number;
  /** Heuristic score in [0, 1] that degradation starts within the horizon. Not a calibrated probability. */
  risk: number;
  category: RiskCategory;
  /** In [0, 1]: grows with sample count, shrinks with variance. */
  confidence: number;
  contributors: Contributor[];
  /** Estimated seconds until latency crosses the degradation threshold; null if not trending up. */
  timeToThresholdS: number | null;
  sampleCount: number;
}

export interface PredictionInsufficient {
  status: 'INSUFFICIENT_EVIDENCE';
  t: number;
  horizonS: number;
  sampleCount: number;
  minSamples: number;
}

export type Prediction = PredictionOk | PredictionInsufficient;

export type CacheStrategy = 'stale-while-revalidate' | 'cache-first';
export type MediaQuality = 'high' | 'med' | 'low';
export type ComputeLocation = 'server' | 'local';

/** Concrete behaviour across the seven official adaptation areas. */
export interface AdaptationPolicy {
  mode: NetworkMode;
  /** Resource loading: warm caches with routes and workspace data. */
  prefetch: boolean;
  /** Resource loading: pause lazy or secondary panels. */
  pauseSecondaryPanels: boolean;
  /** API calls: allow background-priority requests. */
  allowBackgroundRequests: boolean;
  /** API calls: only critical requests go out (everything else waits). */
  essentialRequestsOnly: boolean;
  /** Sync frequency. */
  syncIntervalMs: number;
  syncBatchSize: number;
  syncPaused: boolean;
  /** Media quality. */
  mediaQuality: MediaQuality;
  /** Data compression of sync payloads. */
  compressPayloads: boolean;
  /** Caching strategy for the service worker. */
  cacheStrategy: CacheStrategy;
  /** Computation location for search and statistics. */
  computeLocation: ComputeLocation;
  /** How often the monitor probes when idle (ms). */
  probeIntervalMs: number;
  /** Human-readable reasons, one per adaptation that differs from HEALTHY. */
  notes: string[];
}
