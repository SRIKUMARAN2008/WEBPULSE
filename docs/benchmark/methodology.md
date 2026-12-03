# Benchmark methodology

`npm run bench` (and the in-app **Benchmark** page) runs three clients side by side against the real server:

|                         | Reactive baseline                                                                                                                                                                | Queue only (control)                                                                                     | WebPulse                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Writes                  | One direct REST request per user action (`POST`/`PATCH`/`DELETE /api/tasks`). The user waits for it. Actions on the same task wait for the previous one, as a reactive UI would. | Saved locally first and queued; the user never waits on the network.                                     | Saved locally first and queued; the user never waits on the network.                          |
| On failure              | Nothing is retried; the write is lost (the usual "Something went wrong" toast).                                                                                                  | Kept in the queue; retried with backoff; idempotent replay.                                              | Kept in the queue; retried with backoff; idempotent replay.                                   |
| Monitoring / prediction | None.                                                                                                                                                                            | None: no probes, no forecast, no modes.                                                                  | Same `NetworkEngine` as the web app: probes, features, self-learning forecast, state machine. |
| Adaptation              | None.                                                                                                                                                                            | None: always the HEALTHY policy (sync right after each write, batches of 50, no gzip); only the backoff. | Same policy as the web app: sync interval, batch size, gzip, pause while offline, probe rate. |
| Request timeout         | 8 s                                                                                                                                                                              | 10 s for a sync push                                                                                     | 8 s for probes and API calls, 10 s for a sync push                                            |

**Why the control.** The baseline has no queue, so "baseline loses writes, WebPulse doesn't" mostly shows that an offline queue works. The queue-only client uses exactly the same `SyncEngine`, store and backoff as WebPulse, so the difference between those two columns is what the forecast and the adaptive policy add, and what they cost.

## Same conditions for all three

- **Scenario.** Both clients get their own simulation session running the same scripted, seeded timeline. For `degrading-network` that is healthy 15 s → latency ramps to 1.5 s over 15 s → flaky 10 s (40 % HTTP 503, 10 % hangs) → full outage 15 s → recovery 15 s. Faults are injected for real by the server: delayed responses, 503s, hung requests and destroyed sockets.
- **Workload.** All three perform the same seeded list of user actions: one write every 500 ms for the 70 s scenario (140 writes per run). About 45 % create a task, 45 % edit a task (title or done), and 10 % delete one.
- **Isolation.** Each client has its own workspace and simulation session, so none affects another.

Each session has one seeded random-number stream, and each request draws from it. The clients send different request sequences, so individual faults land on different requests. The timeline (when the ramp, the failures and the outage happen) is identical.

## Metrics

| Metric                 | Definition                                                                                                                                                                                                              |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Acknowledged           | Writes the server confirmed (2xx for the baseline, `applied` in a sync result for the queued clients).                                                                                                                  |
| Lost                   | Intended writes minus acknowledged writes at the end of the run. WebPulse gets up to 60 s after the scenario to drain its queue; anything still unacknowledged counts as lost.                                          |
| Duplicated             | Tasks whose final server `version` is higher than the number of writes the user intended for them. Every applied write bumps the version once, so a duplicate apply shows up here.                                      |
| Final-state mismatches | Field-by-field diff of the final server state (read with `/api/sync/pull`, deletes included) against the state the user intended: tasks missing, tasks with wrong fields or wrong deleted status, and unexpected tasks. |
| Waiting on the network | Sum over user actions of the time the action waited for a network response. Queued writes complete locally, so this is 0 for both queued clients by design.                                                             |
| Action to confirmation | Time from the user's action to the server confirming that write, over acknowledged writes (mean, and the worst run's 95th percentile). Shows how long a write exists only on the device.                                |
| Queue drain            | From the moment the scenario restores connectivity until every write made before that moment is acknowledged. The baseline has no queue.                                                                                |
| Failed requests        | Write/sync requests that timed out, lost their connection or got a non-2xx answer: effort spent sending into a bad network. Probes are counted separately (only WebPulse probes).                                       |
| Request body bytes     | Bytes of request bodies sent (gzip-compressed when WebPulse's policy says so). Probes have no body.                                                                                                                     |
| Offline-first lead     | Seconds before the outage starts that WebPulse first entered CRITICAL (offline-first) mode.                                                                                                                             |

## Prediction evaluation

The forecast is scored offline from the probe and API samples the WebPulse client collected during the run, replayed through a fresh `AdaptivePredictor`, the self-learning forecaster the app uses (it learns as the replay goes, exactly as it does live). A 70 s run is short for learning, so how much learning adds is measured separately over ten-minute sessions: [forecast-learning.md](forecast-learning.md).

- **Degradation event.** Judged at each 1 s step from the samples in the previous 5 s: rolling median latency > 800 ms, or failure rate > 30 %, or 3 consecutive failures. An event starts at the first step that qualifies.
- **Labelling.** One prediction per second. Predictions made while already degraded, with insufficient evidence, or within 15 s of the end of the data are not labelled. A labelled prediction is positive when risk ≥ 0.6, and correct when an event starts in (t, t + 15 s].
- **Reported:** precision, recall, F1, false-alarm rate, missed events, and mean lead time (event start minus the first warning in the 15 s before it). Each comes with the counts it was computed from, pooled over runs. The Brier score (mean of (risk − outcome)², lower is better) scores the risk value itself, not only which side of the 0.6 threshold it falls on.
- **No leakage.** Samples are replayed in time order; at time t the predictor only receives samples with timestamp ≤ t (enforced and tested).
- **N/A.** Any metric whose denominator is zero is reported as N/A, never as a number.

### Reading the numbers

- Recall is computed **per prediction**. A prediction made 14 s before an event counts as a miss if it didn't warn yet, even if a later prediction did. Event-level detection is reported separately as "events with no warning beforehand".
- The warning lead time is measured to the first **degradation event** (usually the moment the ramp pushes median latency over 800 ms). The offline-first lead is measured to the **outage**. They answer different questions, so they differ. The 15 s is the forecast's look-ahead window, not a promised lead time: on degrading-network the first warning comes a mean 6.3 s before the network counts as degraded, and the rising forecast (risk ≥ 0.85) has already switched the app to offline-first a mean 16.3 s before the full outage. Median latency never reaches the 2000 ms CRITICAL line during the ramp, so it is the forecast, not the current state, that triggers that switch.
- These figures come from scripted, simulated scenarios. They show the mechanism works under controlled degradation; they are not a claim about accuracy on real-world networks.
