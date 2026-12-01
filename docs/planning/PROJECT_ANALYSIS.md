# Project analysis

## The problem

Conventional web apps only notice a network problem after a request has already failed. By then the user is staring at a spinner, a write may be lost, and a retry storm may make things worse. Mobile users on trains, campus Wi-Fi and congested 4G see this daily.

## Target users

- **End users** of data-entry web apps (field workers, students, small teams) on unreliable connections.
- **Developers** who want to see, measure and tune how an app behaves under bad networks.
- **Judges** who need a repeatable way to see the difference (the Simulation Lab and Benchmark).

## Approach

Treat the network as a signal that is observed all the time:

**Measure → Predict → Adapt → Recover → Verify**

- _Measure:_ every request goes through one transport that records latency, outcome and timeouts; probes fill idle gaps.
- _Predict:_ a statistical, explainable forecaster gives a risk score for the next 15 s.
- _Adapt:_ a policy changes behaviour in all seven official areas before the network fails.
- _Recover:_ validate connectivity, then drain the queue with backoff and idempotency.
- _Verify:_ acknowledgements, an integrity diff and benchmark metrics prove nothing was lost or duplicated.

## Constraints

- Solo entry, 6-day build (1–6 Dec 2026).
- No Postgres or Docker on the dev machine → PGlite locally, hosted Postgres in production.
- Browser APIs vary: Network Information and Background Sync are not available everywhere, so probes and a foreground sync timer are the primary mechanisms.
- Rules: everything written from 1 Dec; third-party libraries and AI assistance disclosed.

## Risks

See the plan's risk register. The biggest are scope and sync correctness; both are addressed by P0-first ordering and dedicated tests.
