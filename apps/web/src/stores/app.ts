import type {
  AdaptationPolicy,
  Evaluation,
  NetworkMode,
  QueuedOp,
  QueuedOpStatus,
  Sample,
  SyncRunReport,
} from '@webpulse/core';
import { create } from 'zustand';
import type { LocalNote, LocalTask } from '../lib/db';
import type { QueuedRequestInfo } from '../lib/transport';

export interface HistoryPoint {
  t: number;
  /** EWMA latency (ms). */
  latencyMs: number | null;
  p50LatencyMs: number | null;
  risk: number | null;
  confidence: number | null;
  mode: NetworkMode;
  failureRate: number;
  timeoutRate: number;
  simulated: boolean;
}

export type EventKind = 'transition' | 'adaptation' | 'sync' | 'prefetch' | 'info' | 'warning';

export interface AppEvent {
  id: number;
  t: number;
  kind: EventKind;
  message: string;
}

export interface SyncState {
  counts: Record<QueuedOpStatus, number>;
  unsettled: number;
  lastRun: (SyncRunReport & { t: number }) | null;
  lastSuccessAt: number | null;
  lastPullAt: number | null;
  workspaceReady: boolean;
  /** Totals for sync payload compression. */
  compression: { raw: number; sent: number; requests: number };
}

interface AppState {
  evaluation: Evaluation | null;
  policy: AdaptationPolicy | null;
  history: HistoryPoint[];
  lastSample: Sample | null;
  events: AppEvent[];
  browserOnline: boolean;
  simSessionId: string | null;
  tasks: LocalTask[];
  notes: LocalNote[];
  ops: QueuedOp[];
  sync: SyncState;
  updateAvailable: boolean;
  /** The service worker has the app shell cached, so a reload works with no network. */
  offlineReady: boolean;
  /** Non-critical requests the transport is holding until the policy allows them. */
  queuedRequests: QueuedRequestInfo[];
}

const HISTORY_LIMIT = 300;
const EVENT_LIMIT = 150;
let eventId = 0;

const emptyCounts = (): Record<QueuedOpStatus, number> => ({
  pending: 0,
  inflight: 0,
  acked: 0,
  failed: 0,
  conflict: 0,
  discarded: 0,
});

export const useApp = create<AppState>(() => ({
  evaluation: null,
  policy: null,
  history: [],
  lastSample: null,
  events: [],
  browserOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
  simSessionId: null,
  tasks: [],
  notes: [],
  ops: [],
  sync: {
    counts: emptyCounts(),
    unsettled: 0,
    lastRun: null,
    lastSuccessAt: null,
    lastPullAt: null,
    workspaceReady: false,
    compression: { raw: 0, sent: 0, requests: 0 },
  },
  updateAvailable: false,
  offlineReady: false,
  queuedRequests: [],
}));

export function logEvent(kind: EventKind, message: string, t = Date.now()): void {
  useApp.setState((s) => ({
    events: [{ id: ++eventId, t, kind, message }, ...s.events].slice(0, EVENT_LIMIT),
  }));
}

export function pushHistory(point: HistoryPoint): void {
  useApp.setState((s) => ({ history: [...s.history, point].slice(-HISTORY_LIMIT) }));
}

export function patchSync(patch: Partial<SyncState>): void {
  useApp.setState((s) => ({ sync: { ...s.sync, ...patch } }));
}

export function setOps(ops: QueuedOp[]): void {
  const counts = emptyCounts();
  for (const op of ops) counts[op.status]++;
  const unsettled = counts.pending + counts.inflight + counts.conflict + counts.failed;
  // After a reload, the newest acknowledgement still tells the user when sync last worked.
  const lastAck = ops.reduce((m, op) => Math.max(m, op.ackedAt ?? 0), 0) || null;
  useApp.setState((s) => ({
    ops,
    sync: {
      ...s.sync,
      counts,
      unsettled,
      lastSuccessAt: Math.max(s.sync.lastSuccessAt ?? 0, lastAck ?? 0) || null,
    },
  }));
}

/** Per-entity sync status for badges: entityId -> worst unsettled status. */
export function opStatusByEntity(ops: QueuedOp[]): Map<string, 'pending' | 'conflict' | 'failed'> {
  const out = new Map<string, 'pending' | 'conflict' | 'failed'>();
  for (const op of ops) {
    if (op.status === 'conflict' || op.status === 'failed') out.set(op.entityId, op.status);
    else if ((op.status === 'pending' || op.status === 'inflight') && !out.has(op.entityId)) {
      out.set(op.entityId, 'pending');
    }
  }
  return out;
}
