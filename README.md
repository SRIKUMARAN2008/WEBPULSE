<p align="center">
  <a href="https://webpulse-eight.vercel.app">
    <img src="docs/assets/banner.svg" alt="WebPulse: sees network trouble coming, and adapts before it hits" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://webpulse-eight.vercel.app"><img alt="Live demo" src="https://img.shields.io/badge/live%20demo-webpulse--eight.vercel.app-8ea2ff?style=flat-square&logo=vercel&logoColor=white"></a>
  <a href="https://youtu.be/HuyyNrkLXJM"><img alt="Demo video" src="https://img.shields.io/badge/demo%20video-3%20min-ff0033?style=flat-square&logo=youtube&logoColor=white"></a>
  <a href="https://github.com/SRIKUMARAN2008/WEBPULSE/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/SRIKUMARAN2008/WEBPULSE/ci.yml?branch=main&style=flat-square&label=CI"></a>
  <img alt="Tests" src="https://img.shields.io/badge/tests-147%20unit%20%C2%B7%2026%20e2e-34d399?style=flat-square">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-38bdf8?style=flat-square"></a>
  <br>
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178c6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white">
  <img alt="Node 20+" src="https://img.shields.io/badge/Node-%E2%89%A520-5fa04e?style=flat-square&logo=nodedotjs&logoColor=white">
  <img alt="Postgres on Neon" src="https://img.shields.io/badge/Postgres-Neon-00e599?style=flat-square&logo=postgresql&logoColor=white">
  <img alt="PWA, offline-first" src="https://img.shields.io/badge/PWA-offline--first-5a0fc8?style=flat-square&logo=pwa&logoColor=white">
</p>

<p align="center">
  <b><a href="https://webpulse-eight.vercel.app">Live demo</a></b> ·
  <b><a href="https://youtu.be/HuyyNrkLXJM">Demo video</a></b> ·
  <a href="#-quick-start">Quick start</a> ·
  <a href="#-measured-results">Results</a> ·
  <a href="#-3-minute-demo">3-minute demo</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/API.md">API</a>
</p>

---

**WebPulse** is a predictive, network-aware web app built for **SNH'26 · Web Development track · challenge SNH-WD-04**. It measures real network conditions, forecasts the risk of degradation over the next 15 seconds, adapts _before_ the network fails, keeps working offline, and syncs without losing or duplicating data.

> **Measure → Predict → Adapt → Recover → Verify**

<p align="center">
  <img src="docs/assets/screenshots/overview.png" alt="WebPulse overview after a simulated outage: live network state, the 15-second forecast, the risk gauge and the Proactive response card timing each step before the first failure" width="100%">
</p>

## Contents

- [Why WebPulse](#-why-webpulse)
- [Features](#-features)
- [Screenshots](#-screenshots)
- [Measured results](#-measured-results)
- [Architecture](#-architecture)
- [Quick start](#-quick-start)
- [3-minute demo](#-3-minute-demo)
- [Project structure](#-project-structure)
- [Deployment](#-deployment)
- [Documentation](#-documentation)
- [Disclosure](#-disclosure)
- [License](#-license)

## 💡 Why WebPulse

Most web apps only _react_ to the network: when it slows down, the app slows down, and when it drops, unsaved work is lost. WebPulse watches its own requests, forecasts trouble about 15 seconds ahead, and changes how it works before the network fails.

**Who it's for:** people who work on unreliable connections, such as commuters on trains and buses, field staff and students on patchy mobile data or crowded campus Wi-Fi, and anyone in an area with weak coverage. It is also for the teams building web apps for them, as a working reference for predictive, offline-first behaviour.

## ✨ Features

- **Live network monitoring:** every request feeds latency, jitter, failure and timeout features into a ring buffer.
- **Short-term forecast:** an explainable logistic model scores degradation risk for the next 15 s, with an uncertainty cone and the reasons behind it.
- **A forecast that learns your network, on the device:** every forecast is checked against what actually happened 15 s later, and a Bayesian online learner re-weights the signals for _this_ network, starting from hand-set weights and trusting what it learned only as far as its track record earns. No dataset, no server, nothing leaves the device; Sim Lab runs are never kept. On held-out runs it cut false alarms about 3× and raised precision from 51% to 86% ([results](docs/benchmark/forecast-learning.md)).
- **Proactive response, timed:** the overview replays the official example live. When the forecast warns, it ticks off _downloads required resources → queues non-critical requests → compresses future payloads → switches to offline-first_, each with its time after the warning and whether it came before the first failed request.
- **Six network modes:** Healthy, Stable, Degraded, Critical, Offline and Recovering, driven by the forecast and the current state.
- **Offline-first workspace:** tasks and notes live in IndexedDB; the service worker opens the app with no network at all.
- **Lossless sync:** a persistent op queue with idempotency keys and exponential backoff, so nothing is lost or duplicated. Conflicts resolve as keep-mine, keep-server or merge.
- **Switch-network advice:** when the forecast or the current state turns bad, the overview suggests moving to another network before it gets worse, next to the browser's own connection estimate (Network Information API, where supported).
- **Real fault injection:** the Simulation Lab makes the _server_ inject latency, 503s, hangs and dropped connections into one tab's requests.
- **Built-in benchmark:** a conventional reactive client and WebPulse run side by side on the same seeded scenario.
- **Polished UI:** command menu (<kbd>Ctrl</kbd> <kbd>K</kbd> / <kbd>⌘</kbd> <kbd>K</kbd>), a self-ticking demo guide, hand-written SVG charts, WCAG AA contrast (axe-tested) and a mobile layout.

### How it adapts

Each mode sets behaviour in all seven adaptation areas of the challenge:

| Area                 | What changes                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resource loading     | Prefetches and warms the cache when risk rises; secondary panels pause                                                                                         |
| API calls            | Priority transport: sync pulls and list refreshes are background requests, deferred or queued until the network allows them; writes go into the saved op queue |
| Sync frequency       | Interval and batch size per mode, exponential backoff on failure                                                                                               |
| Media quality        | Images requested at high, medium or low quality per mode                                                                                                       |
| Data compression     | Sync bodies gzipped (`CompressionStream`) when the network is degraded                                                                                         |
| Caching              | Service worker switches from stale-while-revalidate to cache-first                                                                                             |
| Computation location | Search and stats run on the server when healthy, locally in IndexedDB otherwise                                                                                |

## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/assets/screenshots/sim-lab.png" alt="Simulation Lab mid-scenario: the app has switched to offline-first while latency is still ramping"></td>
    <td width="50%"><img src="docs/assets/screenshots/analytics.png" alt="Analytics: latency, failures, prediction history and the state timeline on one time axis"></td>
  </tr>
  <tr>
    <td align="center"><b>Simulation Lab</b>: offline-first engaged during the latency ramp, before the outage</td>
    <td align="center"><b>Analytics</b>: every measurement, forecast and decision on one time axis</td>
  </tr>
</table>

## 📊 Measured results

`npm run bench` runs three clients side by side, with the same seeded scenario and the same scripted workload of one task write every 500 ms. Faults are injected by the server for real.

- **Reactive baseline:** a conventional app. One request per action, the user waits, failures are lost.
- **Queue only:** the control. The same offline queue as WebPulse (local-first, idempotent, backoff), with **no prediction** and a fixed sync schedule.
- **WebPulse:** the queue plus monitoring, the 15 s forecast and the adaptive policy.

The baseline against the queue shows what the **queue** buys. The queue against WebPulse shows what the **prediction** buys, and what it costs.

**Sample sizes.** Each scenario ran 3 times (seeds 1, 2 and 3) for each client. A degrading-network run lasts 70 s and makes 140 writes; a flaky-commute run makes 88. That gives **420 and 264 intended writes per client**, and the table sums them over the three runs. Forecast-quality figures are pooled from the same runs: 74 labelled predictions and 3 degradation events on degrading-network, and 46 predictions and 7 events on flaky-commute.

| 3 seeds per scenario (re-run 3 Dec)                 | Reactive baseline | Queue only   | WebPulse                  |
| --------------------------------------------------- | ----------------- | ------------ | ------------------------- |
| Writes lost, degrading-network (of 420)             | 144               | **0**        | **0**                     |
| Writes lost, flaky-commute (of 264)                 | 110               | **0**        | **0**                     |
| Duplicated writes / final-state mismatches (both)   | 0 / 124           | 0 / 0        | 0 / 0                     |
| Time users waited on the network, degrading-network | 226.1 s           | 0 s          | 0 s                       |
| Failed sync requests, degrading-network             | 144               | 19           | **1**                     |
| Failed sync requests, flaky-commute                 | 110               | 28           | **19**                    |
| Request body bytes, degrading-network               | 21.0 KB¹          | 187.7 KB     | **67.0 KB** (gzip)        |
| Backlog drain after reconnect, degrading / flaky    | no queue          | 12.2 / 4.3 s | 7.6 / 4.7 s               |
| Action to server confirmation (mean), degrading     | 0.5 s¹            | 9.8 s        | 9.7 s                     |
| Offline-first engaged before the outage, degrading  | n/a               | n/a          | 3 of 3 runs, 16.3 s ahead |

¹ The baseline sends only the fields and confirms fast, because every write it couldn't confirm is simply lost.

**What the prediction adds over a plain queue.** On the degrading network, WebPulse sees trouble coming and backs off before the outage. It sent 1 failing sync request instead of 19, 64% fewer bytes, and drained the backlog sooner. **What it costs:** it syncs less often while the network is degrading. In this run a write's mean wait for server confirmation came out the same as the queue's (9.7 vs 9.8 s), but the previous run measured it 1.7 s longer, so expect up to about 2 s (the write is safe in the local queue all along). On flaky-commute, where most outages start without warning, the gain is smaller: 19 vs 28 failed requests and half the bytes, but a slightly slower drain. The benefits the benchmark can't measure, such as prefetching, lower media quality and local search, are driven by the same forecast.

Forecast quality is scored separately, from the same runs' samples replayed in time order. On degrading-network, **3 of 3 degradations were warned, with a mean lead of 6.3 s**, every warning was right (precision 100%, 19/19) and there were 0 false alarms in 29 quiet predictions. On flaky-commute, 5 of 7 outages were warned (6.2 s ahead, 17/17 warnings right) and 2 had no warning: they started without any warning signs, which no forecast can see. That is the queue's job, and it lost nothing. (Before the forecast learned on the device, the same benchmark measured a 4.3 s lead, 13/13 warnings and 3 of 6 flaky-commute outages warned.)

**Why 6.3 s and 16.3 s, if the forecast looks 15 s ahead?** The 15 s is the forecast's look-ahead window, not a promised lead time: on degrading-network it first warned a mean 6.3 s before the network began to count as degraded (median latency over 800 ms), and that rising forecast had already switched the app to offline-first a mean 16.3 s before the full outage, which comes later.

Recall _per prediction_ is lower (42% on degrading-network, 19 of 45). It counts every forecast made in the 15 s before an outage, including the early ones made before any warning sign existed, so it can't reach 100% even when every outage is caught. For the question "did the app see it coming?", the per-outage figure above is the one that answers it.

### The forecast learns your network

The live runs above are 70 s each, too short for learning to matter much. `npm run eval:forecast` measures it over longer sessions: about ten minutes of the same seeded fault model per session, replayed in time order, with every forecast scored on an outcome it could not yet see. Held-out seeds 1–5, pooled:

| Hand-set → self-learning       | Degrading network ×8 | Flaky commute ×8  | Mixed (keeps changing) |
| ------------------------------ | -------------------- | ----------------- | ---------------------- |
| Brier score (lower is better)  | 0.231 → **0.151**    | 0.409 → **0.327** | 0.209 → **0.199**      |
| Precision of warnings          | 51% → **86%**        | 62% → **85%**     | 47% → 39%              |
| False-alarm rate               | 7.0% → **2.3%**      | 15.8% → **4.6%**  | 6.9% → **4.9%**        |
| Degradations warned beforehand | 40 / 40 → 40 / 40    | 48 / 88 → 48 / 88 | 31 / 45 → **19 / 45**  |
| Mean warning lead              | 3.0 s → **5.5 s**    | 5.4 s → 5.4 s     | 4.6 s → 5.1 s          |

On a network that behaves consistently, learning makes the forecast both more right and earlier: three times fewer false alarms, and on the degrading network warnings come 2.5 s sooner. **Where it loses:** on a network that keeps switching between a slow-but-steady link and real trouble, it learns that latency is usually harmless and then warns before fewer outages (19 vs 31 of 45). Trust in the learned model swings back towards the hand-set weights as it starts losing, but not fast enough to catch all of them. Learning can be switched off in Settings, and the offline queue protects data either way. Full tables: [forecast-learning.md](docs/benchmark/forecast-learning.md).

### Questions a reviewer might ask

<details>
<summary><b>A plain offline queue already loses nothing. What does the prediction add?</b></summary>

The queue makes the app _safe_; the forecast makes it _efficient_ and lets it act early. With the same queue, WebPulse on degrading-network sent 1 failing sync request instead of 19, sent 64% fewer bytes and drained the backlog sooner, because it switched to offline-first about 16 s before the outage instead of finding out by failing. The same forecast also drives what the benchmark can't count: prefetching before the drop, lower media quality, compressed bodies and search moving to the device.

</details>

<details>
<summary><b>Why is the gain small on flaky-commute?</b></summary>

Most of its outages start with no warning signs, so there is little to predict, and WebPulse behaves much like the queue (19 vs 28 failed requests, half the bytes, a slightly slower drain). This is shown rather than hidden: a forecaster that claimed to see every one of those outages coming would be overfitted. The hand-set thresholds were never tuned to either scenario, and the learner's settings were chosen on different seeds from the ones reported.

</details>

<details>
<summary><b>What does it cost?</b></summary>

While the network is degrading, WebPulse syncs less often, so a write can wait longer for server confirmation: 1.7 s longer on average in the previous run (8.5 s vs 10.2 s), the same in this one (9.8 s vs 9.7 s). The write is saved in the local queue the whole time, and the UI shows it as `pending`. Learning on the device has its own cost on networks that keep changing character; see [The forecast learns your network](#the-forecast-learns-your-network).

</details>

<details>
<summary><b>Why doesn't it show the Wi-Fi name and signal strength, or switch to a stronger network?</b></summary>

A web page can't. Browsers don't expose the Wi-Fi name, signal strength or saved networks (they would reveal where someone is), and only the operating system can change networks. Signal strength would also be the wrong measure: full bars can sit in front of a dead connection, while WebPulse measures what the user actually gets from every request. So WebPulse _suggests_ switching when its forecast turns bad and leaves the choice to the user. Switching networks on its own would also cut off requests mid-flight, which is the kind of loss WebPulse exists to prevent.

</details>

<details>
<summary><b>Is the predictor machine learning?</b></summary>

It starts as a logistic score over hand-weighted network features (latency level, trend and projection, jitter, failure and timeout rates, consecutive failures) and then learns on the device. Nothing is pre-trained and no dataset is used: the forecaster labels its own past forecasts with what actually happened in the next 15 s and updates a Bayesian logistic regression one outcome at a time, with the hand-set weights as its prior. It stays a single logistic model, so every forecast still lists each feature's contribution and the app can always show why the risk is what it is. How it works: [Architecture → Learning on the device](docs/ARCHITECTURE.md#learning-on-the-device-predictionadaptivets).

</details>

These are simulated scenarios; the numbers show the mechanism works, not real-world accuracy. Runs are timed in real wall-clock time, so exact counts shift between re-runs (e.g. 143 vs 144 lost, and the forecast's lead time and recall vary by a few seconds and points). Full tables: [degrading-network](docs/benchmark/results-degrading-network.md) · [flaky-commute](docs/benchmark/results-flaky-commute.md) · [methodology](docs/benchmark/methodology.md).

## 🏗 Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser · apps/web"]
    UI["React pages<br/>zustand stores"] --> Engine["Engine loop<br/>measure → predict → adapt"]
    Engine --> Transport["Priority transport<br/>timeout · dedupe"]
    Engine --> Sync["Sync engine"]
    Sync <--> Queue[("Op queue<br/>IndexedDB")]
    SW["Service worker<br/>precache + runtime cache"]
  end

  subgraph Server["Server · apps/server"]
    Sim["Simulation middleware<br/>per X-WebPulse-Sim session"] --> API["Express API<br/>/probe /tasks /notes /sync<br/>/search /media /sim /health"]
    API --> DB[("Postgres<br/>Neon · PGlite locally")]
  end

  Core["packages/core<br/>pure TypeScript: features, predictor,<br/>state machine, policy, backoff"]

  Transport <-->|HTTP| Sim
  Sync <-->|push / pull| Sim
  Core -.-> Engine
  Core -.-> API
```

The predictor, modes and sync protocol are explained in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Tech stack:** TypeScript throughout · React 19 + Vite + Tailwind CSS (web) · Express + Postgres (server; Neon in production, PGlite locally) · IndexedDB + Workbox service worker (offline) · Vitest + Playwright (tests) · Vercel (hosting).

## 🚀 Quick start

**Try it now:** <https://webpulse-eight.vercel.app>, no install needed.

To run it yourself you need **Node.js 20+**. No database or Docker needed: the server uses embedded PGlite.

```bash
git clone https://github.com/SRIKUMARAN2008/WEBPULSE.git
cd WEBPULSE
npm install
cp apps/server/.env.example apps/server/.env   # simulation on, PGlite, serves the built app
npm run build                                  # build the web app (apps/web/dist)
npm run dev:local                              # API + app on port 8787
```

Offline reload needs the service worker, so test it on the built app (port 8787), not the Vite dev server.

The intro plays once per browser tab; reloads go straight to the app. Add `?intro` to the URL to replay it, or `?nointro` to skip it.

<details>
<summary><b>All scripts</b></summary>

| Command                | What it does                                                             |
| ---------------------- | ------------------------------------------------------------------------ |
| `npm run dev:local`    | API + built app on :8787, always on embedded PGlite                      |
| `npm run dev:server`   | The same, but loads `.env.local` (e.g. a Neon database) if present       |
| `npm run dev:web`      | Vite dev server on :5173 (proxies `/api`)                                |
| `npm run build`        | Type-check and build the web app                                         |
| `npm test`             | Unit, API, benchmark and web sync integration tests (Vitest)             |
| `npm run e2e`          | Build, then Playwright: offline, simulation, conflicts, axe a11y, mobile |
| `npm run bench`        | Baseline vs WebPulse, 3 seeds (about 2 min); writes `docs/benchmark/`    |
| `npm run typecheck`    | `tsc` across all workspaces                                              |
| `npm run lint`         | ESLint                                                                   |
| `npm run format`       | Prettier                                                                 |
| `npm run build:vercel` | Vercel Build Output API bundle (see [Deployment](#-deployment))          |

E2E tests start their own server on port 8799 (in-memory database, simulation on) and use the installed Google Chrome. Set `E2E_CHANNEL=bundled` to use Playwright's Chromium (`npx playwright install chromium`) or `E2E_CHANNEL=msedge` for Edge. `E2E_BASE_URL=<url>` runs the specs against an already-running server instead.

</details>

## 🎬 3-minute demo

**Watch it:** [WebPulse demo video (2:59, YouTube)](https://youtu.be/HuyyNrkLXJM). It follows the steps below.

The **Overview** has a five-step demo guide that ticks each step off as the app observes it, and the forecast chart draws the next 15 seconds ahead of "now": the dashed projection and its uncertainty cone, against the degradation threshold. Press <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>⌘</kbd> <kbd>K</kbd> on a Mac) anywhere for the command menu.

1. Open **Workspace** and add a couple of tasks and a note. They show `synced` within a few seconds.
2. Open **Simulation Lab** and press **Run** next to `degrading-network`; it starts simulating this tab if it isn't already (start with this one: its warning signs build up, so you can watch the forecast act before the outage. `flaky-commute`'s outages come with no warning).
3. Watch **What WebPulse sees**: latency ramps, forecast risk climbs, and the mode moves to Critical (offline-first) _before_ the outage starts. The event list names each adaptation as it switches on.
4. During the outage, go back to **Workspace**: add and edit items. They show `pending`; search runs locally.
5. After recovery, everything returns to `synced`. **Sync Center** shows every op acknowledged. Its "Demo: create a conflict" card shows keep-mine / keep-server / merge.
6. **Benchmark** shows the committed reference figures, and runs the baseline vs queue-only vs WebPulse comparison in your browser (about 85 s).
7. For a real outage, stop the server (or use DevTools → Network → Offline) and reload: the app still opens with your data.

## 📁 Project structure

```text
WEBPULSE/
├── apps/
│   ├── server/          Express API: workspaces, tasks/notes, sync push/pull, search, media, simulation
│   │   ├── src/         routes, middleware, services, db (pg | PGlite), Vercel entry
│   │   ├── scripts/     benchmark runner (npm run bench)
│   │   └── test/        API, simulation and benchmark tests
│   └── web/             React SPA + service worker + IndexedDB
│       ├── src/pages/   Overview, Analytics, Workspace, Sim Lab, Sync Center, Benchmark, Settings
│       ├── src/lib/     runtime, transport, sync, offline store, search, media, prefetch
│       ├── e2e/         Playwright specs (offline, conflicts, a11y, mobile, simulation)
│       └── test/        sync integration test
├── packages/
│   └── core/            I/O-free logic: monitoring, predictor, state machine, policy, backoff, benchmark
├── docs/                architecture, API, requirements, benchmark results, planning, assets
├── scripts/             Vercel build, prerequisite check
├── deploy/              Render Blueprint (alternative host)
├── neon.ts              Neon project config
└── vercel.json          Vercel project config
```

## 🚢 Deployment

**Live:** <https://webpulse-eight.vercel.app> on Vercel (function region `sin1`, next to the Neon database in Singapore). Pushes to `main` deploy to production.

<details>
<summary><b>Vercel (live)</b></summary>

[`scripts/build-vercel.mjs`](scripts/build-vercel.mjs) (`npm run build:vercel`) writes a [Build Output API](https://vercel.com/docs/build-output-api) bundle: the web app goes to Vercel's CDN, and the Express API is bundled with esbuild into one Node function ([`apps/server/src/vercel.ts`](apps/server/src/vercel.ts)) that serves `/api/*`. The pool and migrations are set up once per function instance.

Project settings: install `npm ci --include=dev`, build `node scripts/build-vercel.mjs`, default function region `sin1`, plus `SIMULATION_ENABLED=true`, `SIM_HANG_MS=15000`, `TRUST_PROXY=1`, `LOG_REQUESTS=false` and the two database URLs.

Vercel runs several function instances side by side and sends each request to any of them, so Sim Lab sessions are stored in Postgres (`sim_sessions`) and cached per instance for at most a second: every instance applies the same faults and reports the same session. A destroyed socket would reach the browser as Vercel's own HTTP 500, so on Vercel (`SIM_DROP_MODE=signal`, the default in the Vercel entry) a simulated dropped connection answers `502` with `X-WebPulse-Simulated-Fault: disconnect`. Both the web app and the benchmark turn that into a network error, exactly like a real drop on a long-running server. The first request after a quiet period pays a cold start of a few seconds; during the evaluation window (4–14 Dec) [`keep-warm.yml`](.github/workflows/keep-warm.yml) pings `/api/health` every 5 minutes to avoid it.

</details>

<details>
<summary><b>Database (Neon Postgres)</b></summary>

The project is linked in [`neon.ts`](neon.ts). Set `DATABASE_URL` to the pooled (`-pooler`) connection string for app traffic and `DATABASE_URL_UNPOOLED` to the direct one, which is used only for migrations (retried with backoff if the database is briefly unreachable).

Locally, `neon env pull` writes both URLs to `.env.local` (gitignored), and `npm run dev:server` loads it.

</details>

<details>
<summary><b>Render (alternative)</b></summary>

[`deploy/render.yaml`](deploy/render.yaml) is a Render Blueprint for one long-running Node service that serves the API and the built app (build `npm ci --include=dev && npm run build`, start `npm start`, health check `/api/health`). Set the Blueprint path to `deploy/render.yaml` when creating it. Without `DATABASE_URL` the server uses PGlite on ephemeral disk, which is fine for a demo but loses data on restart.

</details>

## 📚 Documentation

| Document                                                    | What's inside                                         |
| ----------------------------------------------------------- | ----------------------------------------------------- |
| [Requirements](docs/REQUIREMENTS.md)                        | The challenge brief mapped to concrete requirements   |
| [Architecture](docs/ARCHITECTURE.md)                        | Predictor, modes, adaptation policy and sync protocol |
| [API reference](docs/API.md)                                | Every HTTP endpoint, headers and payloads             |
| [Benchmark methodology](docs/benchmark/methodology.md)      | How the three-client comparison is run                |
| [Forecast learning](docs/benchmark/forecast-learning.md)    | Self-learning vs hand-set forecast, held-out seeds    |
| [Implementation plan](docs/planning/IMPLEMENTATION_PLAN.md) | Day-by-day build plan                                 |
| [Project analysis](docs/planning/PROJECT_ANALYSIS.md)       | Problem analysis and design decisions                 |

## 🔍 Disclosure

- **Predictor:** a logistic model whose starting weights are hand-set (not fitted to the benchmark scenarios), which then learns on each device by Bayesian online logistic regression from its own observed outcomes. No pre-trained model and no external dataset are used. Its three learning settings were chosen on synthetic seeds 100–102; all reported learning results use held-out seeds.
- **AI assistance:** Claude Code (Anthropic's Claude), an AI coding assistant, was used throughout development for planning, writing and reviewing code, tests and documentation. Commits it helped write carry a `Co-Authored-By: Claude` trailer. The participant directed the design, reviewed the changes, and understands and can explain all of the code.
- **Third-party libraries:**
  - Runtime: Zod, Express, helmet, cors, express-rate-limit, node-postgres (pg), PGlite, tsx, React, React Router, zustand, idb, lucide-react (icons), clsx and tailwind-merge (class names), Fontsource (Geist, Geist Mono fonts).
  - Animation (intro and landing page only): Motion (`motion`), GSAP with ScrollTrigger and SplitText, Lenis (smooth scrolling). The landing page's code is not precached by the service worker, so installing the app doesn't download these libraries; the pulse trace in its closing panel uses the browser's own Web Animations API.
  - Build and offline: TypeScript, Vite, Tailwind CSS, vite-plugin-pwa, Workbox (precaching, routing, strategies, expiration), esbuild, Neon config (`@neon/config`, `@neon/env`).
  - Testing and tooling: Vitest, supertest, fake-indexeddb, Playwright, axe-core (via `@axe-core/playwright`), ESLint (+ react-hooks plugin), typescript-eslint, Prettier. The UI was also checked once with the [Impeccable](https://impeccable.style) design detector (`npx impeccable detect`), which is not a project dependency.
  - Charts are hand-written SVG; no charting library is used. Their dark "glow" look was inspired by [Peak Chart](https://21st.dev/@louisstudios/components/peak-chart) by Louis Studios, but none of its code is used: an earlier build included it, and it was removed on 2 Dec 2026 because its licence was unclear.
- **Third-party UI component (copied in and adapted):** [Animated List](https://magicui.design/docs/components/animated-list) by Magic UI (MIT), the spring-in rows of the event feeds (`apps/web/src/components/ui/animated-list.tsx`). The item animation is Magic UI's; its one-per-second demo reveal was replaced so the list renders live events as they arrive.
- **Third-party UI component (copied in):** [Image Stream Hero](https://21st.dev/@ruixen.ui/components/image-stream-hero) by [Ruixen UI](https://21st.dev/@ruixen.ui) on 21st.dev (MIT, as listed there), the perspective image corridor on the landing page (`apps/web/src/components/ui/image-stream-hero.tsx`). Only formatting changed and the Next.js `"use client"` directive was removed; its code remains its author's work.
- **Photos:** the ten images in that corridor are from [Unsplash](https://unsplash.com) (Unsplash License), resized and self-hosted in `apps/web/public/stream/` because the CSP only allows same-origin images.
- **Display font:** [Satoshi](https://www.fontshare.com/fonts/satoshi) by Indian Type Foundry, under the ITF Free Font License, loaded from Fontshare's CDN. The licence doesn't allow the font file in a public repository, so it is not committed.
- **Colour palette:** the neutral and network-mode colours are values from [Radix Colors](https://www.radix-ui.com/colors) (MIT, WorkOS) dark scales, copied into the CSS tokens rather than installed as a package.
- **Demo video:** the walkthrough was recorded automatically by a Playwright script driving this app (a local production build with simulation on, the same code as the live site). The narration is an AI voice, Microsoft's neural text-to-speech (`en-US-BrianMultilingualNeural`, via the `edge-tts` Python package), not a human recording, and ffmpeg assembled the video.
- **Services:** Vercel (hosting), Neon (Postgres), GitHub Actions (CI and the keep-warm ping) and Fontshare's CDN (the Satoshi font).

## 📄 License

[MIT](LICENSE) © 2026 SRIKUMARAN2008

<p align="center"><sub>Built solo in six days for SNH'26 · <a href="https://webpulse-eight.vercel.app">webpulse-eight.vercel.app</a></sub></p>
