# Implementation plan

P0 before polish. Each day ends runnable with tests green.

| Day | Date      | Scope                                                                                                                                                                                                                                             | Status                                                |
| --- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | Tue 1 Dec | Monorepo, strict TS, ESLint, Prettier, Vitest. Docs. `packages/core`: ring buffer, features, heuristic predictor, classifier, state machine, policy, backoff, engine + tests.                                                                     | **done** (42 tests)                                   |
| 2   | Wed 2 Dec | Server: config, DB (pg/PGlite), migrations, workspace auth, tasks/notes CRUD, sync push/pull (idempotency, conflicts), simulation middleware + seeded scenarios, probe, media variants, search. Core sync engine + evaluator. Supertest coverage. | **done** (97 tests total)                             |
| 3   | Thu 3 Dec | Web: transport, monitor, engine loop, IndexedDB, sync client, service worker, shell + status pill. Workspace (offline), Sim Lab, Overview. First full manual demo.                                                                                | **done** (106 tests total)                            |
| 4   | Fri 4 Dec | Sync Center, Analytics, Settings. Benchmark (in-browser + `npm run bench`). All 7 adaptation areas visibly working.                                                                                                                               | **done** (108 tests)                                  |
| 5   | Sat 5 Dec | Playwright E2E, bug fixes, a11y, mobile, deploy, record benchmark numbers. **Code freeze 22:00.**                                                                                                                                                 | E2E, a11y, bench, deploy config done; hosting pending |
| 6   | Sun 6 Dec | README, API docs, deploy guide, video, submit **by 13:00**.                                                                                                                                                                                       |                                                       |

## Scope cut order (if behind)

1. In-browser benchmark UI (keep `npm run bench`)
2. Analytics down to 3 charts
3. Manual merge (keep keep-mine / keep-server)
4. Media demo images (keep the endpoint)

Never cut: prediction, offline workspace, queue + idempotency, Sim Lab, measurable comparison.

## Commands

```
npm run typecheck
npm test
npm run lint
```
