import { NetworkEngine } from '../engine.js';
import {
  DEFAULT_EVALUATION_OPTIONS,
  evaluatePredictor,
  type PredictionMetrics,
} from '../evaluation/metrics.js';
import { AdaptivePredictor } from '../prediction/adaptive.js';
import { createRng } from '../rng.js';
import type { Entity, OpResult, Scenario, SyncPullResponse } from '../schemas.js';
import { scenarioDuration } from '../simulation/scenarios.js';
import { SyncEngine } from '../sync/engine.js';
import { MemoryQueueStore, type QueuedOp } from '../sync/store.js';
import { policyFor } from '../adaptation/policy.js';
import type { AdaptationPolicy, NetworkMode, Sample } from '../types.js';
import type { HttpResult, Requester } from './http.js';
import { expectedState, generateWorkload, uuidFromRng, type Intent } from './workload.js';

export interface BenchmarkOptions {
  request: Requester;
  scenario: Scenario;
  seed: number;
  /** One user write every this many ms while the scenario runs. */
  writeIntervalMs?: number;
  /** How long WebPulse may keep draining its queue after the scenario ends. */
  drainTimeoutMs?: number;
  /** Request timeout for both clients (ms). */
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (p: BenchmarkProgress) => void;
}

export interface BenchmarkProgress {
  stage: 'setup' | 'running' | 'draining' | 'checking' | 'done';
  elapsedMs: number;
  totalMs: number;
  webpulseMode: NetworkMode;
  baseline: { acked: number; lost: number };
  webpulse: { acked: number; waiting: number };
}

export interface IntegrityReport {
  /** Entities whose final server state matches the user's intent. */
  matching: number;
  /** Live entities the user created that the server doesn't have. */
  missing: number;
  /** Entities present but with different fields than intended (or wrongly deleted/undeleted). */
  wrongFields: number;
  /** Entities on the server the user never created. */
  extra: number;
}

export type ClientName = 'baseline' | 'queue-only' | 'webpulse';

export interface ClientResult {
  client: ClientName;
  intendedWrites: number;
  /** Writes the server confirmed. */
  acked: number;
  /** Writes the server never applied (intended minus acked at the end). */
  lost: number;
  /** Entities whose server version is higher than the number of intended writes. */
  duplicates: number;
  integrity: IntegrityReport;
  /** Total time user actions waited on the network. */
  blockedMs: number;
  /** Longest single wait on the network for one user action. */
  maxBlockedMs: number;
  /** From connectivity restored to queue empty (WebPulse only). */
  drainMs: number | null;
  /** Write and sync requests (probes are counted separately). */
  requests: number;
  /** Write/sync requests that timed out, lost their connection or got a non-2xx answer. */
  failedRequests: number;
  /** Connectivity probes (WebPulse only; the other clients don't probe). Absent in older results. */
  probeRequests?: number;
  /** Bytes of request bodies sent (probes have none). */
  bytesSent: number;
  /** From the user's action to the server confirming that write, over acked writes. */
  meanAckDelayMs: number | null;
  p95AckDelayMs: number | null;
}

export interface BenchmarkResult {
  scenario: string;
  seed: number;
  startedAt: string;
  durationMs: number;
  writeIntervalMs: number;
  baseline: ClientResult;
  /**
   * Control for the prediction: the same persistent, idempotent queue with backoff, but a fixed
   * sync schedule and no forecast, probes or mode changes. Absent in results saved before it existed.
   */
  queueOnly?: ClientResult;
  webpulse: ClientResult;
  prediction: PredictionMetrics;
  /** WebPulse samples the prediction metrics were computed from. */
  samples: number;
  /** Seconds before the outage that WebPulse switched to offline-first (CRITICAL); null if it didn't. */
  offlineFirstLeadS: number | null;
  /** Seconds before the outage of the first adaptation (DEGRADED or worse); null if none. */
  firstAdaptationLeadS: number | null;
  modeTimeline: { t: number; mode: NetworkMode }[];
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('benchmark aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('benchmark aborted'));
      },
      { once: true },
    );
  });

/** Start (ms from scenario start) of the first offline phase, and of the phase that ends it. */
export function outageWindow(scenario: Scenario): {
  start: number | null;
  restored: number | null;
} {
  let t = 0;
  let start: number | null = null;
  let restored: number | null = null;
  for (const ph of scenario.phases) {
    if (ph.from.offline && start === null) start = t;
    if (!ph.from.offline && start !== null && restored === null) restored = t;
    t += ph.durationMs;
  }
  return { start, restored };
}

function ackDelayStats(delays: number[]): { mean: number | null; p95: number | null } {
  if (delays.length === 0) return { mean: null, p95: null };
  const sorted = [...delays].sort((a, b) => a - b);
  const mean = sorted.reduce((a, d) => a + d, 0) / sorted.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)]!;
  return { mean: Math.round(mean), p95: Math.round(p95) };
}

interface Ctx {
  request: Requester;
  token: string;
  simId: string;
  timeoutMs: number;
}

const authHeaders = (ctx: Ctx, simulate = true): Record<string, string> => ({
  Authorization: `Bearer ${ctx.token}`,
  ...(simulate ? { 'X-WebPulse-Sim': ctx.simId } : {}),
});

const ok2xx = (r: HttpResult): r is Extract<HttpResult, { ok: true }> =>
  r.ok && r.status >= 200 && r.status < 300;

async function setupClient(
  request: Requester,
  scenario: Scenario,
  seed: number,
  timeoutMs: number,
) {
  const ws = await request('/api/workspaces', { method: 'POST' });
  if (!ok2xx(ws)) throw new Error('could not create a benchmark workspace');
  const sim = await request('/api/sim/sessions', { method: 'POST', body: { seed } });
  if (!ok2xx(sim))
    throw new Error('could not create a simulation session (is SIMULATION_ENABLED=true?)');
  const ctx: Ctx = {
    request,
    token: (ws.data as { token: string }).token,
    simId: (sim.data as { id: string }).id,
    timeoutMs,
  };
  return {
    ctx,
    start: async () => {
      const r = await request(`/api/sim/sessions/${ctx.simId}/scenario`, {
        method: 'POST',
        body: { scenario, seed },
      });
      if (!ok2xx(r)) throw new Error('could not start the scenario');
    },
  };
}

/** Final server state (including deletes) compared with what the user intended. */
async function checkIntegrity(ctx: Ctx, intents: readonly Intent[]) {
  const server = new Map<string, Entity>();
  let since = 0;
  for (let page = 0; page < 20; page++) {
    const r = await ctx.request(`/api/sync/pull?since=${since}&limit=1000`, {
      headers: authHeaders(ctx, false),
      timeoutMs: 15_000,
    });
    if (!ok2xx(r)) throw new Error('could not read the final server state');
    const body = r.data as SyncPullResponse;
    for (const c of body.changes) server.set(c.entity.id, c.entity);
    since = body.cursor;
    if (!body.hasMore) break;
  }
  const expected = expectedState(intents);
  const integrity: IntegrityReport = { matching: 0, missing: 0, wrongFields: 0, extra: 0 };
  let duplicates = 0;
  for (const [id, exp] of expected) {
    const got = server.get(id) as (Entity & Record<string, unknown>) | undefined;
    if (got && got.version > exp.writes) duplicates++;
    const live = got && got.deletedAt === null;
    if (exp.deleted) {
      if (live) integrity.wrongFields++;
      else integrity.matching++;
    } else if (!live) {
      integrity.missing++;
    } else if (
      got.title !== exp.fields.title ||
      got.done !== exp.fields.done ||
      got.priority !== exp.fields.priority
    ) {
      integrity.wrongFields++;
    } else {
      integrity.matching++;
    }
  }
  for (const id of server.keys()) if (!expected.has(id)) integrity.extra++;
  return { integrity, duplicates };
}

/** A conventional reactive client: one direct request per action, the user waits, no retry. */
async function runBaseline(
  ctx: Ctx,
  intents: readonly Intent[],
  t0: number,
  signal: AbortSignal | undefined,
  live: { acked: number; lost: number },
): Promise<Omit<ClientResult, 'integrity' | 'duplicates'>> {
  let blockedMs = 0;
  let maxBlockedMs = 0;
  let requests = 0;
  let failedRequests = 0;
  let bytesSent = 0;
  const ackDelays: number[] = [];
  const chains = new Map<string, Promise<void>>();
  const all: Promise<void>[] = [];

  for (const it of intents) {
    await sleep(Math.max(0, t0 + it.at - Date.now()), signal);
    const prev = chains.get(it.entityId) ?? Promise.resolve();
    // Actions on the same task wait for the previous one, as a reactive UI would.
    const p = prev.then(async () => {
      const path = it.type === 'create' ? '/api/tasks' : `/api/tasks/${it.entityId}`;
      const r = await ctx.request(path, {
        method: it.type === 'create' ? 'POST' : it.type === 'update' ? 'PATCH' : 'DELETE',
        headers: authHeaders(ctx),
        body:
          it.type === 'create'
            ? { id: it.entityId, ...it.fields }
            : it.type === 'update'
              ? it.fields
              : undefined,
        timeoutMs: ctx.timeoutMs,
      });
      requests++;
      bytesSent += r.bytesSent;
      blockedMs += r.latencyMs;
      maxBlockedMs = Math.max(maxBlockedMs, r.latencyMs);
      if (ok2xx(r)) {
        live.acked++;
        ackDelays.push(Date.now() - (t0 + it.at));
      } else {
        live.lost++;
        failedRequests++;
      }
    });
    chains.set(it.entityId, p);
    all.push(p);
  }
  await Promise.all(all);
  const ack = ackDelayStats(ackDelays);
  return {
    client: 'baseline',
    intendedWrites: intents.length,
    acked: live.acked,
    lost: intents.length - live.acked,
    blockedMs,
    maxBlockedMs,
    drainMs: null,
    requests,
    failedRequests,
    bytesSent,
    meanAckDelayMs: ack.mean,
    p95AckDelayMs: ack.p95,
  };
}

/**
 * A local-first client with the persistent, idempotent queue.
 * - adaptive (WebPulse): probes, forecasts and changes its sync policy by network mode.
 * - not adaptive (queue-only control): always uses the HEALTHY policy (sync right after each
 *   write, batches of 50, no compression) and relies only on the queue's backoff after failures.
 */
async function runQueuedClient(
  adaptive: boolean,
  ctx: Ctx,
  intents: readonly Intent[],
  t0: number,
  scenarioEnd: number,
  restoredAt: number | null,
  drainTimeoutMs: number,
  seed: number,
  signal: AbortSignal | undefined,
  live: { acked: number; waiting: number; mode: NetworkMode },
) {
  // The same self-learning forecaster as the web app, starting from its hand-set prior.
  const engine = new NetworkEngine(Date.now(), { predictor: new AdaptivePredictor() });
  const samples: Sample[] = [];
  const modeTimeline: { t: number; mode: NetworkMode }[] = [];
  let policy: AdaptationPolicy = adaptive
    ? engine.evaluate(Date.now()).policy
    : policyFor('HEALTHY', null);
  let requests = 0;
  let failedRequests = 0;
  let probeRequests = 0;
  let bytesSent = 0;
  const record = (r: HttpResult, kind: Sample['kind']) => {
    bytesSent += r.bytesSent;
    if (kind === 'probe') {
      probeRequests++;
    } else {
      requests++;
      if (!ok2xx(r)) failedRequests++;
    }
    const s: Sample = {
      t: Date.now(),
      latencyMs: r.latencyMs,
      ok: r.ok && r.status < 500,
      timeout: !r.ok && r.kind === 'timeout',
      kind,
      simulated: true,
    };
    samples.push(s);
    engine.record(s);
  };

  const rng = createRng(seed ^ (adaptive ? 0xbeef : 0xcafe));
  const sync = new SyncEngine({
    store: new MemoryQueueStore(),
    keepFinished: 100_000,
    newId: () => uuidFromRng(rng),
    transport: {
      async push(ops, { compress }) {
        const r = await ctx.request('/api/sync/push', {
          method: 'POST',
          headers: authHeaders(ctx),
          body: { ops },
          compress,
          timeoutMs: 10_000,
        });
        record(r, 'api');
        if (!r.ok) throw new Error(r.kind);
        if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
        return (r.data as { results: OpResult[] }).results;
      },
    },
  });

  let probeInFlight = false;
  let syncing = false;
  let nextSyncAt = 0;
  const versions = new Map<string, number>();

  const evaluateTimer = setInterval(() => {
    if (!adaptive) return;
    const ev = engine.evaluate(Date.now());
    policy = ev.policy;
    live.mode = ev.mode;
    const last = modeTimeline[modeTimeline.length - 1];
    if (!last || last.mode !== ev.mode) modeTimeline.push({ t: Date.now() - t0, mode: ev.mode });
  }, 1000);

  const probeTimer = setInterval(() => {
    if (!adaptive) return;
    const last = engine.history.last();
    if (probeInFlight || (last && Date.now() - last.t < policy.probeIntervalMs)) return;
    probeInFlight = true;
    void ctx
      .request('/api/probe', { headers: { 'X-WebPulse-Sim': ctx.simId }, timeoutMs: 4000 })
      .then((r) => record(r, 'probe'))
      .finally(() => {
        probeInFlight = false;
      });
  }, 250);

  const syncTimer = setInterval(() => {
    if (syncing || policy.syncPaused || Date.now() < nextSyncAt) return;
    syncing = true;
    nextSyncAt = Date.now() + policy.syncIntervalMs;
    void sync
      .runOnce({ batchSize: policy.syncBatchSize, compress: policy.compressPayloads })
      .then(async () => {
        const c = await sync.counts();
        live.acked = c.acked;
        live.waiting = c.pending + c.inflight + c.conflict + c.failed;
      })
      .finally(() => {
        syncing = false;
      });
  }, 250);

  try {
    for (const it of intents) {
      await sleep(Math.max(0, t0 + it.at - Date.now()), signal);
      // Local-first: the write is "done" for the user as soon as it is queued (no network wait).
      const base = it.type === 'create' ? 0 : (versions.get(it.entityId) ?? 0);
      versions.set(it.entityId, base + 1);
      await sync.enqueue({
        opId: uuidFromRng(rng),
        entityType: 'task',
        entityId: it.entityId,
        type: it.type,
        payload: it.fields,
        baseVersion: base,
        createdAt: Date.now(),
      });
      if (!policy.syncPaused && policy.syncIntervalMs <= 3000) nextSyncAt = 0;
    }
    await sleep(Math.max(0, scenarioEnd - Date.now()), signal);
    const deadline = Date.now() + drainTimeoutMs;
    while (Date.now() < deadline) {
      const unsettled = await sync.unsettledCount();
      live.waiting = unsettled;
      if (unsettled === 0) break;
      await sleep(250, signal);
    }
  } finally {
    clearInterval(evaluateTimer);
    clearInterval(probeTimer);
    clearInterval(syncTimer);
  }

  const counts = await sync.counts();
  const acked = counts.acked;
  const ops: QueuedOp[] = await sync.list();
  // Ops are created at the user's action time, so ackedAt - createdAt is the time to durability.
  const ack = ackDelayStats(
    ops.flatMap((op) =>
      op.status === 'acked' && op.ackedAt !== null ? [op.ackedAt - op.createdAt] : [],
    ),
  );
  // Backlog drain: from connectivity restored until every write made before that moment is
  // acknowledged. (New writes keep arriving during recovery, so "queue empty" is the wrong clock.)
  let drainMs: number | null = null;
  if (restoredAt !== null) {
    const restoredWall = t0 + restoredAt;
    const backlog = ops.filter((op) => op.createdAt < restoredWall);
    if (backlog.length > 0 && backlog.every((op) => op.status === 'acked' && op.ackedAt !== null)) {
      const lastAck = Math.max(...backlog.map((op) => op.ackedAt!));
      drainMs = Math.max(0, lastAck - restoredWall);
    }
  }
  return {
    result: {
      client: adaptive ? ('webpulse' as const) : ('queue-only' as const),
      intendedWrites: intents.length,
      acked,
      lost: intents.length - acked,
      // Local writes don't wait on the network.
      blockedMs: 0,
      maxBlockedMs: 0,
      drainMs,
      requests,
      failedRequests,
      probeRequests,
      bytesSent,
      meanAckDelayMs: ack.mean,
      p95AckDelayMs: ack.p95,
    },
    samples,
    modeTimeline,
  };
}

/**
 * Runs the same seeded scenario and the same scripted workload against (a) a reactive baseline
 * client, (b) a queue-only client (offline queue, no prediction) and (c) the WebPulse client, at
 * the same time, each with its own workspace and its own simulation session, then checks the final
 * server state of each. (b) isolates what the forecast and adaptive policy add over the queue.
 */
export async function runBenchmark(options: BenchmarkOptions): Promise<BenchmarkResult> {
  const {
    request,
    scenario,
    seed,
    writeIntervalMs = 500,
    drainTimeoutMs = 60_000,
    timeoutMs = 8000,
    signal,
    onProgress,
  } = options;
  const durationMs = scenarioDuration(scenario);
  const intents = generateWorkload(seed, durationMs, writeIntervalMs);
  const { start: outageStart, restored } = outageWindow(scenario);
  const baseLive = { acked: 0, lost: 0 };
  const wpLive = { acked: 0, waiting: 0, mode: 'HEALTHY' as NetworkMode };
  const queueLive = { acked: 0, waiting: 0, mode: 'HEALTHY' as NetworkMode };
  const startedAt = new Date().toISOString();

  const progress = (stage: BenchmarkProgress['stage'], t0: number) =>
    onProgress?.({
      stage,
      elapsedMs: Math.max(0, Date.now() - t0),
      totalMs: durationMs,
      webpulseMode: wpLive.mode,
      baseline: { ...baseLive },
      webpulse: { acked: wpLive.acked, waiting: wpLive.waiting },
    });

  progress('setup', Date.now());
  const base = await setupClient(request, scenario, seed, timeoutMs);
  const queue = await setupClient(request, scenario, seed, timeoutMs);
  const wp = await setupClient(request, scenario, seed, timeoutMs);
  await Promise.all([base.start(), queue.start(), wp.start()]);
  const t0 = Date.now();
  const ticker = setInterval(
    () => progress(Date.now() - t0 < durationMs ? 'running' : 'draining', t0),
    500,
  );

  try {
    const [baseRun, queueRun, wpRun] = await Promise.all([
      runBaseline(base.ctx, intents, t0, signal, baseLive),
      runQueuedClient(
        false,
        queue.ctx,
        intents,
        t0,
        t0 + durationMs,
        restored,
        drainTimeoutMs,
        seed,
        signal,
        queueLive,
      ),
      runQueuedClient(
        true,
        wp.ctx,
        intents,
        t0,
        t0 + durationMs,
        restored,
        drainTimeoutMs,
        seed,
        signal,
        wpLive,
      ),
    ]);
    clearInterval(ticker);
    progress('checking', t0);

    const [baseCheck, queueCheck, wpCheck] = await Promise.all([
      checkIntegrity(base.ctx, intents),
      checkIntegrity(queue.ctx, intents),
      checkIntegrity(wp.ctx, intents),
    ]);

    const { metrics } = evaluatePredictor(wpRun.samples, new AdaptivePredictor(), {
      ...DEFAULT_EVALUATION_OPTIONS,
    });

    const leadBefore = (modes: NetworkMode[]) => {
      if (outageStart === null) return null;
      const first = wpRun.modeTimeline.find((m) => modes.includes(m.mode) && m.t <= outageStart);
      return first ? Math.round((outageStart - first.t) / 100) / 10 : null;
    };

    const result: BenchmarkResult = {
      scenario: scenario.name,
      seed,
      startedAt,
      durationMs,
      writeIntervalMs,
      baseline: { ...baseRun, ...baseCheck },
      queueOnly: { ...queueRun.result, ...queueCheck },
      webpulse: { ...wpRun.result, ...wpCheck },
      prediction: metrics,
      samples: wpRun.samples.length,
      offlineFirstLeadS: leadBefore(['CRITICAL', 'OFFLINE']),
      firstAdaptationLeadS: leadBefore(['DEGRADED', 'CRITICAL', 'OFFLINE']),
      modeTimeline: wpRun.modeTimeline,
    };
    progress('done', t0);
    return result;
  } finally {
    clearInterval(ticker);
    await Promise.all(
      [base.ctx.simId, queue.ctx.simId, wp.ctx.simId].map((id) =>
        request(`/api/sim/sessions/${id}`, { method: 'DELETE' }),
      ),
    );
  }
}
