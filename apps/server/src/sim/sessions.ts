import { randomUUID } from 'node:crypto';
import {
  createRng,
  profileAt,
  scenarioDuration,
  SIM_PRESETS,
  type Rng,
  type Scenario,
  type ScenarioPosition,
  type SimProfile,
} from '@webpulse/core';
import type { Queryable } from '../db/client.js';

export interface SimStats {
  requests: number;
  delayed: number;
  totalDelayMs: number;
  failures: number;
  timeouts: number;
  disconnects: number;
}

/** What a session simulates. Shared by every server instance through the database. */
export interface SimConfig {
  /** Static profile, used when no scenario is running. */
  profile: SimProfile;
  presetName: string | null;
  scenario: { def: Scenario; startedAt: number } | null;
}

/** One instance's copy of a session: shared config plus local RNG and not-yet-saved stats. */
export interface SimSession {
  id: string;
  seed: number;
  config: SimConfig;
  rng: Rng;
  revision: number;
  statsEpoch: number;
  /** Stats counted on this instance and not yet added to the database row. */
  pending: SimStats;
  checkedAt: number;
  flushedAt: number;
}

export interface SimSessionView {
  id: string;
  seed: number;
  presetName: string | null;
  profile: SimProfile;
  scenario: (ScenarioPosition & { name: string; elapsedMs: number; durationMs: number }) | null;
  stats: SimStats;
}

interface Row {
  id: string;
  seed: number | string | bigint;
  config: SimConfig | string;
  revision: number;
  stats_epoch: number;
  requests: number;
  delayed: number;
  total_delay_ms: number | string | bigint;
  failures: number;
  timeouts: number;
  disconnects: number;
}

const freshStats = (): SimStats => ({
  requests: 0,
  delayed: 0,
  totalDelayMs: 0,
  failures: 0,
  timeouts: 0,
  disconnects: 0,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const COLUMNS =
  'id, seed, config, revision, stats_epoch, requests, delayed, total_delay_ms, failures, timeouts, disconnects';

const parseConfig = (c: Row['config']): SimConfig =>
  typeof c === 'string' ? (JSON.parse(c) as SimConfig) : c;

const rowStats = (r: Row): SimStats => ({
  requests: Number(r.requests),
  delayed: Number(r.delayed),
  totalDelayMs: Number(r.total_delay_ms),
  failures: Number(r.failures),
  timeouts: Number(r.timeouts),
  disconnects: Number(r.disconnects),
});

const addStats = (a: SimStats, b: SimStats): SimStats => ({
  requests: a.requests + b.requests,
  delayed: a.delayed + b.delayed,
  totalDelayMs: a.totalDelayMs + b.totalDelayMs,
  failures: a.failures + b.failures,
  timeouts: a.timeouts + b.timeouts,
  disconnects: a.disconnects + b.disconnects,
});

export interface SimSessionStoreOptions {
  now?: () => number;
  /** How stale an instance's copy of a session may get before it is re-read. */
  refreshMs?: number;
  /** How often an instance adds its counted stats to the shared row. */
  flushMs?: number;
  /** Sessions unused for this long are deleted. */
  idleMs?: number;
  maxSessions?: number;
}

/**
 * Simulation sessions, stored in the database and cached per server instance.
 *
 * Serverless hosts run several instances side by side and route each request to any of them, so
 * a session kept only in one instance's memory is unknown to the others: their requests go
 * unsimulated and the Sim Lab sees the session vanish. Here every instance reads the session's
 * config from the shared row (at most once per refreshMs; writes made on this instance apply
 * at once) and adds the stats it counted to that row (at most once per flushMs).
 *
 * Each instance draws faults from its own RNG seeded with the session seed, so on one
 * long-running server a scenario replayed with the same seed and request sequence injects the
 * same faults, exactly as before. Across several instances the draws are seeded but interleaved.
 */
export class SimSessionStore {
  private readonly cache = new Map<string, SimSession>();
  private readonly now: () => number;
  private readonly refreshMs: number;
  private readonly flushMs: number;
  private readonly idleMs: number;
  private readonly maxSessions: number;

  constructor(
    private readonly db: Queryable,
    options: SimSessionStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.refreshMs = options.refreshMs ?? 1000;
    this.flushMs = options.flushMs ?? 1000;
    this.idleMs = options.idleMs ?? 60 * 60 * 1000;
    this.maxSessions = options.maxSessions ?? 500;
  }

  async create(seed?: number): Promise<SimSessionView> {
    await this.evict();
    const s = seed ?? Math.floor(Math.random() * 2 ** 31);
    const config: SimConfig = {
      profile: { ...SIM_PRESETS.normal },
      presetName: 'normal',
      scenario: null,
    };
    const { rows } = await this.db.query<Row>(
      `INSERT INTO sim_sessions (id, seed, config) VALUES ($1, $2, $3::jsonb) RETURNING ${COLUMNS}`,
      [randomUUID(), s, JSON.stringify(config)],
    );
    return this.viewOf(this.adopt(rows[0]!), rowStats(rows[0]!));
  }

  /** The session's current state, read from the database. */
  async view(id: string): Promise<SimSessionView | undefined> {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.db.query<Row>(
      `UPDATE sim_sessions SET last_seen = now() WHERE id = $1 RETURNING ${COLUMNS}`,
      [id],
    );
    const row = rows[0];
    if (!row) {
      this.cache.delete(id);
      return undefined;
    }
    const session = this.adopt(row);
    return this.viewOf(session, addStats(rowStats(row), session.pending));
  }

  async setProfile(
    id: string,
    profile: SimProfile,
    presetName: string | null,
  ): Promise<SimSessionView | undefined> {
    const config: SimConfig = { profile: { ...profile }, presetName, scenario: null };
    return this.write(id, config, { clearStats: false });
  }

  /** Starts a scripted scenario: stats are cleared and the RNG restarts from the (new) seed. */
  async startScenario(
    id: string,
    def: Scenario,
    seed?: number,
  ): Promise<SimSessionView | undefined> {
    const config: SimConfig = {
      profile: { ...SIM_PRESETS.normal },
      presetName: null,
      scenario: { def, startedAt: this.now() },
    };
    return this.write(id, config, { clearStats: true, seed });
  }

  async reset(id: string): Promise<SimSessionView | undefined> {
    const config: SimConfig = {
      profile: { ...SIM_PRESETS.normal },
      presetName: 'normal',
      scenario: null,
    };
    return this.write(id, config, { clearStats: true });
  }

  async delete(id: string): Promise<boolean> {
    this.cache.delete(id);
    if (!UUID.test(id)) return false;
    const { rows } = await this.db.query<{ id: string }>(
      'DELETE FROM sim_sessions WHERE id = $1 RETURNING id',
      [id],
    );
    return rows.length > 0;
  }

  /**
   * The session for a simulated request. Uses this instance's copy while it is fresh, and
   * re-reads the shared row otherwise. If the database can't be reached, a stale copy is still
   * used rather than dropping the simulation.
   */
  async resolve(id: string): Promise<SimSession | undefined> {
    if (!UUID.test(id)) return undefined;
    const cached = this.cache.get(id);
    if (cached && this.now() - cached.checkedAt < this.refreshMs) return cached;
    let row: Row | undefined;
    try {
      const { rows } = await this.db.query<Row>(
        `SELECT ${COLUMNS} FROM sim_sessions WHERE id = $1`,
        [id],
      );
      row = rows[0];
    } catch (err) {
      if (cached) return cached;
      throw err;
    }
    if (!row) {
      this.cache.delete(id);
      return undefined;
    }
    return this.adopt(row);
  }

  /** The profile in force right now (scenario timeline or static profile). */
  currentProfile(session: SimSession): SimProfile {
    const { scenario, profile } = session.config;
    if (!scenario) return profile;
    return profileAt(scenario.def, this.now() - scenario.startedAt).profile;
  }

  /** Adds this instance's counted stats to the shared row, if they are due. */
  async flush(session: SimSession, force = false): Promise<void> {
    if (!force && this.now() - session.flushedAt < this.flushMs) return;
    const d = session.pending;
    if (d.requests === 0) return;
    session.pending = freshStats();
    session.flushedAt = this.now();
    try {
      await this.db.query(
        `UPDATE sim_sessions SET
           requests = requests + $3, delayed = delayed + $4, total_delay_ms = total_delay_ms + $5,
           failures = failures + $6, timeouts = timeouts + $7, disconnects = disconnects + $8,
           last_seen = now()
         WHERE id = $1 AND stats_epoch = $2`,
        [
          session.id,
          session.statsEpoch,
          d.requests,
          d.delayed,
          d.totalDelayMs,
          d.failures,
          d.timeouts,
          d.disconnects,
        ],
      );
    } catch (err) {
      // Keep the counts for the next flush instead of losing them.
      session.pending = addStats(session.pending, d);
      throw err;
    }
  }

  private async write(
    id: string,
    config: SimConfig,
    opts: { clearStats: boolean; seed?: number },
  ): Promise<SimSessionView | undefined> {
    if (!UUID.test(id)) return undefined;
    const { rows } = await this.db.query<Row>(
      `UPDATE sim_sessions SET
         config = $2::jsonb,
         seed = COALESCE($3, seed),
         revision = revision + 1,
         stats_epoch = stats_epoch + $4,
         requests = CASE WHEN $4 = 1 THEN 0 ELSE requests END,
         delayed = CASE WHEN $4 = 1 THEN 0 ELSE delayed END,
         total_delay_ms = CASE WHEN $4 = 1 THEN 0 ELSE total_delay_ms END,
         failures = CASE WHEN $4 = 1 THEN 0 ELSE failures END,
         timeouts = CASE WHEN $4 = 1 THEN 0 ELSE timeouts END,
         disconnects = CASE WHEN $4 = 1 THEN 0 ELSE disconnects END,
         last_seen = now()
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, JSON.stringify(config), opts.seed ?? null, opts.clearStats ? 1 : 0],
    );
    const row = rows[0];
    if (!row) {
      this.cache.delete(id);
      return undefined;
    }
    // adopt() restarts the RNG when the seed or stats epoch changed (scenario start, reset) and
    // continues it otherwise (profile change), on this instance and, once they re-read, on others.
    const session = this.adopt(row);
    return this.viewOf(session, addStats(rowStats(row), session.pending));
  }

  /** Updates this instance's copy from a database row and returns it. */
  private adopt(row: Row): SimSession {
    const now = this.now();
    const seed = Number(row.seed);
    const statsEpoch = Number(row.stats_epoch);
    const existing = this.cache.get(row.id);
    if (existing) {
      if (existing.seed !== seed || existing.statsEpoch !== statsEpoch) {
        existing.rng = createRng(seed);
      }
      if (existing.statsEpoch !== statsEpoch) existing.pending = freshStats();
      existing.seed = seed;
      existing.config = parseConfig(row.config);
      existing.revision = Number(row.revision);
      existing.statsEpoch = statsEpoch;
      existing.checkedAt = now;
      return existing;
    }
    const session: SimSession = {
      id: row.id,
      seed,
      config: parseConfig(row.config),
      rng: createRng(seed),
      revision: Number(row.revision),
      statsEpoch,
      pending: freshStats(),
      checkedAt: now,
      flushedAt: now,
    };
    this.cache.set(row.id, session);
    return session;
  }

  private viewOf(session: SimSession, stats: SimStats): SimSessionView {
    const { scenario: running, presetName } = session.config;
    let scenario: SimSessionView['scenario'] = null;
    if (running) {
      const elapsedMs = this.now() - running.startedAt;
      scenario = {
        ...profileAt(running.def, elapsedMs),
        name: running.def.name,
        elapsedMs,
        durationMs: scenarioDuration(running.def),
      };
    }
    return {
      id: session.id,
      seed: session.seed,
      presetName,
      profile: this.currentProfile(session),
      scenario,
      stats,
    };
  }

  private async evict(): Promise<void> {
    const cutoff = this.now() - this.idleMs;
    for (const [id, s] of this.cache) if (s.checkedAt < cutoff) this.cache.delete(id);
    await this.db.query(
      `DELETE FROM sim_sessions
       WHERE last_seen < now() - make_interval(secs => $1)
          OR id IN (SELECT id FROM sim_sessions ORDER BY last_seen DESC OFFSET $2)`,
      [this.idleMs / 1000, this.maxSessions - 1],
    );
  }
}
