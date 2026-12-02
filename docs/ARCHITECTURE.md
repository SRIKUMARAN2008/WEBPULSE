# Architecture

```
Browser (apps/web)                                   Server (apps/server)
┌───────────────────────────────────────────┐        ┌─────────────────────────────────┐
│ Pages (React) ── stores (zustand)          │        │ Express                          │
│      │                                     │  HTTP  │  simulation middleware (per     │
│ Engine loop ── NetworkEngine (core)        │◀──────▶│    X-WebPulse-Sim session)       │
│      │  measure → predict → adapt          │        │  auth (bearer → workspace)       │
│ Transport (priority, queue, dedupe)        │        │  /probe /tasks /notes /sync      │
│ Sync engine ◀─ op queue (IndexedDB)        │        │  /search /media /sim /health     │
│ Service worker: precache + runtime cache   │        │  Postgres (pg │ PGlite)           │
└───────────────────────────────────────────┘        └─────────────────────────────────┘
                 ▲                                                   ▲
                 └──────────── packages/core (pure TypeScript) ──────┘
```

## Packages

| Path            | Role                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------- |
| `packages/core` | Pure, I/O-free logic shared by web, server benchmark and CLI. Unit-tested once.              |
| `apps/server`   | Express API, fault injection, Postgres (PGlite locally). Serves the built SPA in production. |
| `apps/web`      | Vite + React SPA, IndexedDB, service worker.                                                 |

## Core modules (`packages/core/src`)

| Module                    | Responsibility                                                                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `types.ts`                | `Sample`, `Features`, `Prediction`, `NetworkMode`, `AdaptationPolicy`                                                                               |
| `monitor/ring-buffer.ts`  | Bounded history (default 600 samples)                                                                                                               |
| `monitor/features.ts`     | Windowed features: EWMA, median, slope, jitter, failure/timeout rates, consecutive failures. Ignores samples after `now` (no leakage).              |
| `prediction/predictor.ts` | `Predictor` interface (pluggable)                                                                                                                   |
| `prediction/heuristic.ts` | Logistic-of-weighted-features risk score with per-feature contributions, confidence and time-to-threshold                                           |
| `state/classify.ts`       | Rule-based current-state detection, optionally raised by a confident forecast                                                                       |
| `state/machine.ts`        | Six modes with hysteresis: escalate after k bad evaluations, de-escalate after a cooldown and m good ones; OFFLINE/CRITICAL exit through RECOVERING |
| `adaptation/policy.ts`    | Mode (+ forecast) → behaviour in all 7 official adaptation areas, with human-readable notes                                                         |
| `sync/backoff.ts`         | Exponential backoff with equal jitter                                                                                                               |
| `engine.ts`               | `NetworkEngine`: record samples, `evaluate(now)` → features, prediction, mode, policy, transition                                                   |
| `rng.ts`                  | Seeded PRNG for repeatable scenarios and tests                                                                                                      |

## Prediction

1. Features over a short (10 s) and long (60 s) window.
2. Each feature is normalised (mostly to [0, 1]) against the baseline (150 ms) and the degraded threshold (800 ms).
3. `risk = logistic(bias + Σ weightᵢ · featureᵢ)`. The weighted terms are returned, sorted by magnitude, so the UI can say _why_.
4. `timeToThresholdS` extrapolates the latency slope to the threshold (null beyond 60 s or with no upward trend).
5. Confidence = sample factor × stability (falls with jitter / latency).
6. Fewer than 5 samples in the long window → `INSUFFICIENT_EVIDENCE`.

Weights and thresholds are hand-set from first principles (see `DEFAULT_HEURISTIC_CONFIG` in `heuristic.ts`). They were written before the simulation scenarios and the evaluator existed and have not been changed since, so they are not fitted to the benchmark scenarios. The evaluator only scores the forecast; it is not used to tune it. There is no trained model.

## Modes

| Mode       | Entered when                                                                              |
| ---------- | ----------------------------------------------------------------------------------------- |
| HEALTHY    | Low latency, no failures, low risk                                                        |
| STABLE     | Some failures, jitter, or risk ≥ 0.3                                                      |
| DEGRADED   | Median ≥ 800 ms, failure rate ≥ 20 %, or confident risk ≥ 0.6                             |
| CRITICAL   | Median ≥ 2000 ms, failure rate ≥ 50 %, or confident risk ≥ 0.85                           |
| OFFLINE    | 3 consecutive failed requests, or the browser reports offline                             |
| RECOVERING | Requests succeed after OFFLINE / CRITICAL; held for 3 good evaluations and a 5 s cooldown |

## Database (Day 2)

| Table            | Key columns                                                        |
| ---------------- | ------------------------------------------------------------------ |
| `workspaces`     | id, token_hash (SHA-256), created_at                               |
| `tasks`, `notes` | id (uuid), workspace_id, fields…, version, updated_at, deleted_at  |
| `processed_ops`  | op_id PK (idempotency key), workspace_id, result jsonb, created_at |
| `change_log`     | seq bigserial, workspace_id, entity_type, entity_id, version, op   |

## Web app (`apps/web/src`)

| Module                            | Responsibility                                                                                                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/transport.ts`                | Every API call: timing and outcome → monitor samples, priority gating from the policy, a deferred-request queue (non-critical reads held until the policy allows them, released each evaluation), GET dedupe, gzip bodies |
| `lib/runtime.ts`                  | Evaluates the engine every second, probes when idle (interval from the policy), applies policy side effects                                                                                                               |
| `lib/db.ts`                       | IndexedDB: tasks, notes, op queue, meta (token, pull cursor, media index)                                                                                                                                                 |
| `lib/workspace.ts`                | Local-first writes: entity + op in one IndexedDB transaction                                                                                                                                                              |
| `lib/sync.ts`                     | Sync rounds on the policy's interval/batch/compression, Web Locks single writer, pull by cursor                                                                                                                           |
| `lib/search.ts`                   | Search and stats on the server or locally, per the policy's computation location                                                                                                                                          |
| `lib/media.ts`, `lib/prefetch.ts` | Media variants by quality; cache warm-up when the forecast rises                                                                                                                                                          |
| `sw.ts`                           | Precached shell; media cached stale-while-revalidate or cache-first, as the page instructs                                                                                                                                |

Measurement rules learned while testing:

- Responses served from the service worker cache are tagged `X-WebPulse-Cache: hit` and **not** recorded as
  network samples, otherwise cached images make a dead network look healthy.
- RECOVERING exits only to HEALTHY or STABLE. DEGRADED readings during recovery (outage failures still in the
  10 s window) restart validation instead of ending it, and only 12 consecutive CRITICAL readings relapse.
- Prefetch requests are marked essential and start in parallel, because the decision to warm caches is made
  before conditions get worse; a 30 s cooldown stops repeat downloads.

## Benchmark (`packages/core/src/benchmark`)

`runBenchmark` drives a reactive baseline client, a queue-only control (the same `SyncEngine` with a
fixed sync schedule and no prediction) and a WebPulse client (the same `NetworkEngine`, `SyncEngine`
and policy as the app) against the real server at the same time. Each client has its own
workspace and simulation session. It is used by `npm run bench` (Node, in-process server) and by the
in-app Benchmark page (browser, same origin). Afterwards it reads the final server state and diffs it
against the intended state. See [benchmark/methodology.md](benchmark/methodology.md).
