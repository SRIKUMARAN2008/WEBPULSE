# Requirements: SNH-WD-04 "WebPulse: Predictive Network-Aware Application"

Source: the SNH'26 Web Development track page, as captured on 24 Nov 2026.
**Re-check on kick-off (1 Dec):** compare the live track page against this file and record any change in the log at the bottom.

Each item is labelled **OFFICIAL** (from the track page) or **ENHANCEMENT** (our own choice).

## Problem

Web apps react to network conditions: when the network slows, the app slows. Build one that anticipates degradation before it happens and restructures how it operates.

## Official requirements

| #   | Requirement                                        | How WebPulse satisfies it                                                                                                            | Status                 |
| --- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| O1  | Network monitoring                                 | Every API request plus adaptive probes record latency, outcome and timeouts into a bounded history (`RingBuffer`, `computeFeatures`) | core done              |
| O2  | Short-horizon connectivity prediction              | `HeuristicPredictor`: 15 s horizon, risk, category, confidence, contributors, time-to-threshold, or `INSUFFICIENT_EVIDENCE`          | core done              |
| O3  | Adapt resource loading                             | Prefetch / cache warm-up when risk rises; secondary panels pause in CRITICAL                                                         | policy done, web Day 3 |
| O4  | Adapt API calls                                    | Priority transport: background calls deferred, writes queued                                                                         | policy done, web Day 3 |
| O5  | Adapt sync frequency                               | Interval and batch size per mode, backoff on failure                                                                                 | policy + backoff done  |
| O6  | Adapt media quality                                | `/api/media/:id?q=high                                                                                                               | med                    | low`, chosen per mode | policy done, server Day 2 |
| O7  | Adapt data compression                             | gzip (`CompressionStream`) of sync bodies when degraded                                                                              | policy done, Day 2–3   |
| O8  | Adapt caching                                      | Service worker: stale-while-revalidate ↔ cache-first                                                                                 | policy done, Day 3     |
| O9  | Adapt computation location                         | Search/stats on server when healthy, IndexedDB when degraded                                                                         | policy done, Day 2–3   |
| O10 | Offline capability                                 | Installable shell + IndexedDB-first workspace                                                                                        | Day 3                  |
| O11 | Adaptive synchronisation                           | Persistent op queue, backoff, idempotency keys, conflict detection                                                                   | Day 2                  |
| O12 | Measurable improvement under simulated degradation | Seeded scenario: reactive baseline vs WebPulse                                                                                       | Day 4                  |

The official example: _predict degradation within ~15 s, then download required resources → queue non-critical requests → compress future payloads → switch to offline-first._ The default horizon is 15 s to match it.

## Enhancements

| #   | Enhancement                                                                                           |
| --- | ----------------------------------------------------------------------------------------------------- |
| E1  | Network Simulation Lab with real server-side fault injection and seeded scenarios                     |
| E2  | Prediction evaluation: precision, recall, F1, false-alarm rate, lead time, with sample counts and N/A |
| E3  | Sync Center with keep-mine / keep-server / merge conflict resolution                                  |
| E4  | 7-page developer-tool dashboard                                                                       |
| E5  | Six-state machine with hysteresis and cooldown                                                        |

## Honesty rules

- The predictor is a **statistical heuristic**, never described as AI or ML.
- No invented accuracy figures. Metrics show **N/A** when a denominator is zero.
- Simulated measurements are labelled **SIMULATED**.

## Change log

| Date       | Change                                                                                 |
| ---------- | -------------------------------------------------------------------------------------- |
| 1 Dec 2026 | File created from the plan. Live track page still to be re-checked by the participant. |
