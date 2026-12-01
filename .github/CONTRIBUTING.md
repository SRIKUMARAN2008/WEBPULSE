# Contributing to WebPulse

Thanks for your interest! WebPulse started as a solo SNH'26 hackathon entry, so during the
judging period (until 14 Dec 2026) pull requests won't be merged, but issues and ideas are welcome.

## Setup

```bash
npm install
cp apps/server/.env.example apps/server/.env
npm run build
npm run dev:local   # http://localhost:8787
```

## Before opening a pull request

```bash
npm run format
npm run lint
npm run typecheck
npm test
npm run e2e         # if you changed the UI or offline behaviour
```

## Conventions

- TypeScript strict everywhere. Logic that doesn't need I/O belongs in `packages/core`, with unit tests.
- Keep the predictor explainable: no opaque models, and don't tune thresholds to the benchmark scenarios.
- One logical change per commit, with a message in the imperative mood ("Add …", "Fix …").
