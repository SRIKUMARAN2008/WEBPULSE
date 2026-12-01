# WebPulse: Predictive Network-Aware Application

SNH'26 · Web Development track · Challenge **SNH-WD-04**

WebPulse measures real network conditions, forecasts short-term degradation, adapts before the network fails, keeps working offline, and syncs without losing or duplicating data.

**Measure → Predict → Adapt → Recover → Verify**

**Live demo:** https://webpulse-eight.vercel.app · **Repo:** https://github.com/SRIKUMARAN2008/WEBPULSE

Docs: [Requirements](docs/REQUIREMENTS.md) · [Architecture](docs/ARCHITECTURE.md) · [API reference](docs/API.md) · [Benchmark method](docs/benchmark/methodology.md) · [Build plan](docs/IMPLEMENTATION_PLAN.md)

## The problem

Most web apps only react to the network: when it slows down, the app slows down, and when it drops, unsaved work is lost. WebPulse watches its own requests, forecasts trouble about 15 seconds ahead, and changes how it works before the network fails.

## How it adapts

The forecast and the current state drive one of six modes (Healthy, Stable, Degraded, Critical, Offline, Recovering). Each mode sets behaviour in all seven adaptation areas of the challenge:

| Area                 | What changes                                                                    |
| -------------------- | ------------------------------------------------------------------------------- |
| Resource loading     | Prefetches and warms the cache when risk rises; secondary panels pause          |
| API calls            | Priority transport: background calls deferred, writes queued                    |
| Sync frequency       | Interval and batch size per mode, exponential backoff on failure                |
| Media quality        | Images requested at high, medium or low quality per mode                        |
| Data compression     | Sync bodies gzipped (`CompressionStream`) when the network is degraded          |
| Caching              | Service worker switches from stale-while-revalidate to cache-first              |
| Computation location | Search and stats run on the server when healthy, locally in IndexedDB otherwise |

Offline, the app still opens (service worker) with your data (IndexedDB). Edits go into a persistent queue and sync with idempotency keys, so nothing is lost or duplicated, and conflicts can be resolved as keep-mine, keep-server or merge.

## Architecture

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

Details of the predictor, modes and sync protocol are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Tech stack:** TypeScript throughout · React + Vite + Tailwind CSS (web) · Express + Postgres (server; Neon in production, PGlite locally) · IndexedDB + Workbox service worker (offline) · Vitest + Playwright (tests) · Vercel (hosting).

## Layout

| Path            | What                                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core` | Shared, I/O-free logic: monitoring features, heuristic predictor, state machine, adaptation policy, backoff                     |
| `apps/server`   | Express API: workspaces, tasks/notes, sync push/pull, search, media, simulation                                                 |
| `apps/web`      | React SPA: Overview, Analytics, Workspace (offline-first), Sim Lab, Sync Center, Benchmark, Settings; service worker; IndexedDB |
| `docs/`         | Requirements, architecture, analysis, plan                                                                                      |

## Develop

Requires Node.js 20+.

```
npm install
cp apps/server/.env.example apps/server/.env   # simulation on, PGlite, serves the built app
npm run build        # build the web app (apps/web/dist)
npm run dev:server   # API + built app on http://localhost:8787 (uses .env.local, e.g. Neon, if present)
npm run dev:local    # the same, but always embedded PGlite: never touches a hosted database
npm run dev:web      # optional: Vite dev server on http://localhost:5173 (proxies /api)
npm test             # unit, API, benchmark and web sync integration tests
npm run bench        # baseline vs WebPulse, 3 seeds (about 2 min); writes docs/benchmark/
npm run e2e          # build, then Playwright: offline, simulation, conflicts, axe a11y, mobile
npm run typecheck
npm run lint
```

Offline reload needs the service worker, so test it on the built app (port 8787), not the Vite dev server.

E2E tests start their own server on port 8799 (in-memory database, simulation on) and use the
installed Google Chrome; set `E2E_CHANNEL=bundled` to use Playwright's Chromium (`npx playwright
install chromium`) or `E2E_CHANNEL=msedge` for Edge. `E2E_BASE_URL=http://localhost:8787` runs
the specs against an already-running server instead, e.g. one backed by Neon.

## Deploy

**Live demo: https://webpulse-eight.vercel.app** (Vercel, function region `sin1`, next to the
Neon database in Singapore).

The database is Neon Postgres (project linked in `neon.ts`): set `DATABASE_URL` to the pooled
(`-pooler`) connection string for app traffic and `DATABASE_URL_UNPOOLED` to the direct one,
which is used only for migrations (retried with backoff if the database is briefly unreachable).

**Vercel (live).** [`scripts/build-vercel.mjs`](scripts/build-vercel.mjs) (`npm run build:vercel`)
writes a [Build Output API](https://vercel.com/docs/build-output-api) bundle: the web app goes to
Vercel's CDN, and the Express API is bundled with esbuild into one Node function
([`apps/server/src/vercel.ts`](apps/server/src/vercel.ts)) that serves `/api/*`. The pool and
migrations are set up once per function instance. Project settings: install
`npm ci --include=dev`, build `node scripts/build-vercel.mjs`, default function region `sin1`,
plus `SIMULATION_ENABLED=true`, `SIM_HANG_MS=15000`, `TRUST_PROXY=1`, `LOG_REQUESTS=false` and
the two database URLs. Pushes to `main` deploy to production.

Two differences from a long-running server: Sim Lab sessions live in the function instance's
memory, so a fresh instance (rare at demo traffic) ends any running scenario and the Sim Lab
reports the session as gone; and a simulated disconnect reaches the browser as an HTTP 500 rather
than a dropped connection. The client treats both the same way (failed sample, op kept and
retried). The first request after a quiet period pays a cold start of a few seconds.

**Render (alternative).** [`render.yaml`](render.yaml) is a Render Blueprint for one long-running
Node service that serves the API and the built app (build `npm ci --include=dev && npm run build`,
start `npm start`, health check `/api/health`). Render asks for a card even on the free plan.
Without `DATABASE_URL` the server uses PGlite on ephemeral disk, which is fine for a demo but
loses data on restart.

Locally, `neon env pull` writes both URLs to `.env.local` (gitignored), and `npm run dev:server`
loads it, so local development talks to the linked Neon branch.

## Measured results

`npm run bench` runs a conventional reactive client and WebPulse side by side, with the same seeded
scenario and the same scripted workload of one task write every 500 ms. Faults are injected by the
server for real. Full tables: [degrading-network](docs/benchmark/results-degrading-network.md),
[flaky-commute](docs/benchmark/results-flaky-commute.md). Method: [methodology](docs/benchmark/methodology.md).

| 3 seeds per scenario (re-run 1 Dec)                        | Reactive baseline | WebPulse                  |
| ---------------------------------------------------------- | ----------------- | ------------------------- |
| Writes lost, degrading-network (of 420)                    | 143               | **0**                     |
| Writes lost, flaky-commute (of 264)                        | 110               | **0**                     |
| Duplicated writes                                          | 0                 | **0**                     |
| Final-state mismatches vs user intent (both scenarios)     | 124               | **0**                     |
| Time users waited on the network, degrading-network        | 219.4 s           | **0 s**                   |
| Backlog drain after reconnect (mean)                       | no queue          | 7.4 s / 5.2 s             |
| Offline-first engaged before the outage, degrading-network | n/a               | 3 of 3 runs, 16.8 s ahead |

Forecast quality is scored separately, from the same runs' samples replayed in time order. On
degrading-network: precision 100% (17/17 warnings), recall 37% per prediction (17/46), 0 false
alarms in 29 quiet predictions, 4 of 4 events warned with a mean lead of 7.8 s. On flaky-commute,
3 of 6 events had no warning: those were outages that started without any warning signs. These
are simulated scenarios; the numbers show the mechanism works, not real-world accuracy. Runs are
timed in real wall-clock time, so exact counts shift slightly between re-runs (e.g. 143 vs 144 lost).

## Judge demo (about 3 minutes)

The **Overview** has a five-step demo guide that ticks each step off as the app observes it, and
the forecast chart under the network state draws the next 15 seconds ahead of "now": the dashed
projection and its uncertainty cone, against the degradation threshold. Press **Ctrl K** (**⌘ K** on
a Mac) anywhere for the command menu: run a scenario, drop the connection, sync, or type any text to
add it as a task.

1. Open **Workspace** and add a couple of tasks and a note. They show `synced` within a few seconds.
2. Open **Simulation Lab**, press **Simulate this tab**, then **Run** `degrading-network`.
3. Watch **What WebPulse sees**: latency ramps, forecast risk climbs, and the mode moves to Critical
   (offline-first) before the outage starts. The event list names each adaptation as it switches on.
4. During the outage, go back to **Workspace**: add and edit items. They show `pending`; search runs locally.
5. After recovery, everything returns to `synced`. **Sync Center** shows every op acknowledged.
   Its "Demo: create a conflict" card shows keep-mine / keep-server / merge.
6. **Benchmark** runs the baseline-vs-WebPulse comparison in the browser (about 85 s).
7. For a real outage, stop the server (or use DevTools → Network → Offline) and reload: the app still opens
   with your data.

## Disclosure

- **Predictor:** a statistical heuristic (logistic of hand-weighted features). No machine-learning model and no external dataset are used. Weights and thresholds are hand-set, not fitted to the benchmark scenarios.
- **AI assistance:** an AI coding assistant was used during development. All code is understood and explainable by the participant.
- **Third-party libraries:**
  - Runtime: Zod, Express, helmet, cors, express-rate-limit, node-postgres (pg), PGlite, tsx, React, React Router, zustand, idb, lucide-react (icons), Fontsource (Bricolage Grotesque, Geist, Geist Mono fonts).
  - Build and offline: TypeScript, Vite, Tailwind CSS, vite-plugin-pwa, Workbox, esbuild, Neon config (`@neon/config`, `@neon/env`).
  - Testing and tooling: Vitest, supertest, fake-indexeddb, Playwright, axe-core (via `@axe-core/playwright`), ESLint (+ react-hooks plugin), typescript-eslint, Prettier.
  - Charts are hand-written SVG; no charting library is used.
- **Services:** Vercel (hosting) and Neon (Postgres).
