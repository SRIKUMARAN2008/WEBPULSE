# Requirements: SNH-WD-04 "WebPulse: Predictive Network-Aware Application"

Source: the SNH'26 Web Development track page, as captured on 24 Nov 2026.
**Re-check on kick-off (1 Dec):** compare the live track page against this file and record any change in the log at the bottom.

Each item is labelled **OFFICIAL** (from the track page) or **ENHANCEMENT** (our own choice).

## Problem

Web apps react to network conditions: when the network slows, the app slows. Build one that anticipates degradation before it happens and restructures how it operates.

## Official requirements: checklist

Every item below is built, wired into the running app, and covered by tests. "Where to see it" is for a reviewer with the app open; Sim Lab's `degrading-network` scenario exercises all of them in about 70 s.

### Challenge: predict short-term connectivity and proactively modify…

| #   | Requirement               | How WebPulse does it                                                                                                                                                                                                      | Where to see it                                   | Tests                                                 | Status |
| --- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------- | ------ |
| O3  | Resource loading          | Cache warm-up (page code, workspace data, med/low media) when forecast risk passes 40%; secondary panels pause in CRITICAL                                                                                                | Overview → Proactive response; event log          | `policy-backoff-engine.test.ts`                       | ✅     |
| O4  | API calls                 | Priority transport. Background requests (sync pull, media-list refresh) are held in DEGRADED/RECOVERING; non-critical reads wait in a deferred-request queue and go out when the policy allows; writes go to the op queue | Overview → Adaptations → API calls ("· N queued") | `transport.test.ts`                                   | ✅     |
| O5  | Synchronization frequency | Interval 3 s → 10 s → 20 s → paused, batch 50 → 20 → 5, exponential backoff on failure                                                                                                                                    | Sync Center; Overview → Sync frequency            | `policy-backoff-engine.test.ts`, `sync.test.ts`       | ✅     |
| O6  | Media quality             | `/api/media/:id?q=high\|med\|low`, chosen per mode                                                                                                                                                                        | Workspace → media panel                           | `api.test.ts` (real PNG variants shrink with quality) | ✅     |
| O7  | Data compression          | Sync bodies gzipped with `CompressionStream` when degraded; the server inflates them                                                                                                                                      | Workspace → sync line ("gzip −N KB")              | `api.test.ts` (gzip bodies)                           | ✅     |
| O8  | Caching                   | Service worker switches stale-while-revalidate ↔ cache-first; app shell precached                                                                                                                                         | Overview → Caching                                | `policy-backoff-engine.test.ts`, `offline.spec.ts`    | ✅     |
| O9  | Computation location      | Search and stats on the server when healthy, over IndexedDB when degraded or when the server fails                                                                                                                        | Workspace → search ("computed on …")              | `api.test.ts`, `sync-integration.test.ts`             | ✅     |

### Example: "Connectivity degradation likely within 15 seconds." It proactively…

| Step                                | How WebPulse does it                                                                                                                                                                 | Where to see it                                         | Tests                                      | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------ | ------ |
| Predicts degradation within 15 s    | `AdaptivePredictor` (hand-set `HeuristicPredictor` prior, learned on the device): 15 s horizon, risk, confidence, contributors, time-to-threshold ("Degradation likely within ~N s") | Overview → Forecast · next 15 s                         | `prediction.test.ts`, `evaluation.test.ts` | ✅     |
| Downloads required resources        | `warmCaches()` on the first warning                                                                                                                                                  | Overview → Proactive response (timed after the warning) | `playbook.test.ts`                         | ✅     |
| Queues non-critical requests        | Deferred-request queue in the transport; writes in the persistent op queue                                                                                                           | Proactive response; API calls row                       | `transport.test.ts`, `sync.test.ts`        | ✅     |
| Compresses future payloads          | gzip of sync bodies from DEGRADED on                                                                                                                                                 | Proactive response                                      | `api.test.ts`                              | ✅     |
| Switches to offline-first execution | Forecast risk ≥ 85% alone escalates to CRITICAL, before requests fail                                                                                                                | Proactive response ("before failure"); mode badge       | `state.test.ts`, `simulation.spec.ts`      | ✅     |

### Expected output: a working application demonstrating…

| #   | Requirement                                        | How WebPulse does it                                                                                | Where to see it                    | Tests                                                          | Status |
| --- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------- | ------ |
| O1  | Network monitoring                                 | Every request plus adaptive probes record latency, outcome and timeouts into a bounded history      | Overview → Network state, timeline | `monitor.test.ts`                                              | ✅     |
| O2  | Connectivity prediction                            | See the example table above                                                                         | Overview → Forecast                | `prediction.test.ts`                                           | ✅     |
| O3  | Proactive resource management                      | Warm-up, request queueing and panel pausing driven by the forecast                                  | Overview → Proactive response      | `playbook.test.ts`, `transport.test.ts`                        | ✅     |
| O11 | Adaptive synchronization                           | Persistent op queue, backoff, idempotency keys, conflict detection and resolution, cadence per mode | Sync Center                        | `sync.test.ts`, `sync-integration.test.ts`, `conflict.spec.ts` | ✅     |
| O10 | Offline capability                                 | Installable, precached shell; IndexedDB-first workspace; reload with no network                     | DevTools → Offline, then reload    | `offline.spec.ts`                                              | ✅     |
| O12 | Measurable improvement under simulated degradation | Seeded scenarios: reactive baseline vs queue-only vs WebPulse, in-browser and in `npm run bench`    | Benchmark page; `docs/benchmark/`  | `benchmark.test.ts`                                            | ✅     |

**Known limits, stated openly:** mean warning lead is 6.3 s before the network counts as degraded (offline-first came about 16 s before the outage on `degrading-network`); per-prediction recall is about 40%; on `flaky-commute` 2 of 7 outages start with no warning signs, so offline-first could not come early there. On a network that keeps changing character, the on-device learning warns before fewer outages than the hand-set weights (19 vs 31 of 45 in `npm run eval:forecast`).

## Enhancements

| #   | Enhancement                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------- |
| E1  | Network Simulation Lab with real server-side fault injection and seeded scenarios                     |
| E2  | Prediction evaluation: precision, recall, F1, false-alarm rate, lead time, with sample counts and N/A |
| E3  | Sync Center with keep-mine / keep-server / merge conflict resolution                                  |
| E4  | 7-page developer-tool dashboard                                                                       |
| E5  | Six-state machine with hysteresis and cooldown                                                        |

## Honesty rules

- The predictor is described exactly as what it is: a hand-set logistic score that learns on the device by Bayesian online logistic regression from its own outcomes. Never called "AI", never claimed to be pre-trained, and its learning results are reported only on held-out seeds, including where it does worse.
- No invented accuracy figures. Metrics show **N/A** when a denominator is zero.
- Simulated measurements are labelled **SIMULATED**.

## Change log

| Date       | Change                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ |
| 1 Dec 2026 | File created from the plan. Live track page still to be re-checked by the participant.                                   |
| 3 Dec 2026 | Rewritten as a checklist with app locations and tests; added the deferred-request queue and the Proactive response card. |
| 3 Dec 2026 | Forecast learns on the device (`AdaptivePredictor`); honesty rule updated to describe it exactly.                        |
