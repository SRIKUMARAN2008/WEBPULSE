# Architecture

```
Browser (apps/web)                                   Server (apps/server)
┌───────────────────────────────────────────┐        ┌─────────────────────────────────┐
│ Pages (React) ── stores (zustand)          │        │ Express                          │
│      │                                     │  HTTP  │  simulation middleware (per     │
│ Engine loop ── NetworkEngine (core)        │◀──────▶│    X-WebPulse-Sim session)       │
│      │  measure → predict → adapt          │        │  auth (bearer → workspace)       │
│ Transport (priority, timeout, dedupe)      │        │  /probe /tasks /notes /sync      │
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

Weights are hand-set and tuned against seeded scenarios with the evaluator. There is no trained model.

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
