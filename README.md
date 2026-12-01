# WebPulse: Predictive Network-Aware Application

SNH'26 · Web Development track · Challenge **SNH-WD-04**

WebPulse measures real network conditions, forecasts short-term degradation, adapts before the network fails, keeps working offline, and syncs without losing or duplicating data.

**Measure → Predict → Adapt → Recover → Verify**

> Work in progress (build window 1–6 Dec 2026). See [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) and the [API reference](docs/API.md).

## Layout

| Path            | What                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------- |
| `packages/core` | Shared, I/O-free logic: monitoring features, heuristic predictor, state machine, adaptation policy, backoff |
| `apps/server`   | Express API: workspaces, tasks/notes, sync push/pull, search, media, simulation                             |
| `apps/web`      | React SPA (Day 3)                                                                                           |
| `docs/`         | Requirements, architecture, analysis, plan                                                                  |

## Develop

Requires Node.js 20+.

```
npm install
npm run dev:server   # API on http://localhost:8787 (copy apps/server/.env.example to .env first)
npm test
npm run typecheck
npm run lint
```

## Disclosure

- **Predictor:** a statistical heuristic (logistic of hand-weighted features). No machine-learning model and no external dataset are used.
- **AI assistance:** an AI coding assistant was used during development. All code is understood and explainable by the participant.
- **Third-party libraries (so far):** TypeScript, Zod, Express, PGlite, node-postgres (pg), helmet, cors, express-rate-limit, tsx, Vitest, supertest, ESLint, typescript-eslint, Prettier. The full list will be kept here as libraries are added.
