# API reference

Base path: `/api`. JSON in and out. Entity routes need `Authorization: Bearer <token>` from `POST /api/workspaces`.

## Conventions

| Header                          | Meaning                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `Authorization: Bearer <token>` | Workspace token (256-bit, stored server-side only as SHA-256)                |
| `Idempotency-Key: <uuid>`       | Optional on REST writes; a retry with the same key returns the stored result |
| `Content-Encoding: gzip`        | Accepted on any JSON body (used for sync payloads when degraded)             |
| `X-WebPulse-Sim: <session id>`  | Applies that simulation session's faults to the request                      |
| `X-WebPulse-Simulated: 1`       | Response header: the request went through fault injection                    |
| `X-WebPulse-Replayed: true`     | Response header: the write was an idempotent replay                          |

Errors are `{ "error": string }`, plus `issues` for validation failures. No stack traces are returned.

- JSON bodies are limited to 512 KB (after gzip is inflated); larger bodies get `413`.
- Writes, sync and the simulation control routes share a per-IP rate limit (`RATE_LIMIT_PER_MIN`, default 1200); over it, `429`.
- Two requests racing to write the same op or create the same entity: the loser gets `409 { "error": "concurrent write, retry" }`. Retrying with the same op id or `Idempotency-Key` returns the stored result.

## Health and monitoring

| Method | Path      | Notes                                                                      |
| ------ | --------- | -------------------------------------------------------------------------- |
| GET    | `/health` | `{ status, db, simulationEnabled, uptimeS }`                               |
| GET    | `/probe`  | `{ t }`, `Cache-Control: no-store`; timed by the client to measure latency |

## Workspaces

| Method | Path             | Notes                                                    |
| ------ | ---------------- | -------------------------------------------------------- |
| POST   | `/workspaces`    | → 201 `{ workspaceId, token }` (the token is shown once) |
| GET    | `/workspaces/me` | → `{ workspaceId, createdAt }`                           |

## Tasks and notes

`/tasks` fields: `title` (1–200), `done`, `priority` (`low` \| `normal` \| `high`).
`/notes` fields: `title` (1–200), `body` (≤ 20 000).
Every entity also has `id`, `version`, `updatedAt`, `deletedAt`.

| Method | Path                       | Notes                                                                                                                                                |
| ------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/tasks`                   | Live (not deleted) tasks, newest first                                                                                                               |
| GET    | `/tasks/:id`               | 404 if missing or deleted                                                                                                                            |
| POST   | `/tasks`                   | Body: fields (+ optional client `id`). → 201 entity, 409 if the id exists                                                                            |
| PATCH  | `/tasks/:id`               | Body: fields + `baseVersion`. → 200, 409 `{ error, entity }` on a stale version. Without `baseVersion` the current version is used (last write wins) |
| DELETE | `/tasks/:id?baseVersion=n` | Soft delete. → 200 entity with `deletedAt`                                                                                                           |

Same routes under `/notes`. REST writes and sync share one code path, so both are versioned, logged and idempotent.

## Sync

### `POST /sync/push`

```json
{
  "ops": [
    {
      "opId": "uuid",
      "entityType": "task",
      "entityId": "uuid",
      "type": "create|update|delete",
      "payload": {},
      "baseVersion": 0,
      "createdAt": 0
    }
  ]
}
```

Up to 200 ops, applied in order in one transaction. The web client also caps each push at 256 KB of ops, so a long offline backlog of large notes goes out in several pushes instead of one that would exceed the body limit. Response: `{ results: OpResult[], serverTime }`, where each result is
`{ opId, status: "applied"|"conflict"|"rejected", replayed, entityType, entityId, entity, error? }`.

- A known `opId` returns its stored result with `replayed: true`. It is never applied twice.
- `update`/`delete` need `baseVersion` to equal the server version, otherwise `conflict` with the current server entity.
- After a conflict or rejection, later ops for the same entity in the batch are refused as `conflict`.
- An `update` based on the version that deleted an entity restores it.

### `GET /sync/pull?since=<cursor>&limit=<n>`

→ `{ changes: [{ seq, entityType, entity }], cursor, hasMore }`, the latest state per entity changed after `since` (deletes come back with `deletedAt` set).

## Search

`GET /search?q=<text>&limit=<n>` → `{ computed: "server", results: [{ entityType, entity }], stats: { tasks, done, openHighPriority, notes }, tookMs }`. Task titles, note titles and note bodies are matched case-insensitively. `%` and `_` are matched literally.

## Media

| Method | Path                          | Notes                                                                      |
| ------ | ----------------------------- | -------------------------------------------------------------------------- |
| GET    | `/media`                      | `[{ id, title, bytes: { high, med, low } }]`                               |
| GET    | `/media/:id?q=high\|med\|low` | PNG; 1280×800, 640×400 or 240×150. `X-WebPulse-Media-Bytes` gives the size |

## Simulation (only when `SIMULATION_ENABLED=true`)

These control routes are never subject to fault injection.

| Method | Path                         | Notes                                                                                     |
| ------ | ---------------------------- | ----------------------------------------------------------------------------------------- |
| GET    | `/sim`                       | `{ enabled, presets, scenarios }` (works even when disabled)                              |
| POST   | `/sim/sessions`              | Body `{ seed? }` → 201 session view                                                       |
| GET    | `/sim/sessions/:id`          | `{ id, seed, presetName, profile, scenario, stats }`                                      |
| PUT    | `/sim/sessions/:id/profile`  | `{ preset }` or `{ profile: { latencyMs, jitterMs, failureRate, timeoutRate, offline } }` |
| POST   | `/sim/sessions/:id/scenario` | `{ name }` or `{ scenario }`, plus optional `seed`                                        |
| POST   | `/sim/sessions/:id/reset`    | Back to `normal`, stats cleared                                                           |
| DELETE | `/sim/sessions/:id`          | → 204                                                                                     |

Presets: `normal`, `increased-latency`, `high-latency`, `random-failures`, `intermittent`, `disconnect`.
Scenarios: `degrading-network` (healthy 15 s → ramp 15 s → flaky 10 s → outage 15 s → recovery 15 s), `flaky-commute`, `recovery`.

Faults per request: `offline` destroys the socket; `timeoutRate` hangs for `SIM_HANG_MS` and then destroys it; `failureRate` returns HTTP 503 after the delay; otherwise the request is delayed by `latencyMs ± jitterMs`. Each request draws from the session's seeded RNG, so the same seed and request sequence give the same faults. Sessions are stored in the database (table `sim_sessions`), so every server instance knows them; each instance re-reads a session at most once a second and adds its request counts to the shared stats at most once a second. On a single server the fault sequence is fully repeatable; across several instances each one draws from its own copy of the seeded RNG.
