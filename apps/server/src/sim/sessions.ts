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

export interface SimStats {
  requests: number;
  delayed: number;
  totalDelayMs: number;
  failures: number;
  timeouts: number;
  disconnects: number;
}

export interface SimSession {
  id: string;
  createdAt: number;
  lastSeen: number;
  seed: number;
  rng: Rng;
  /** Static profile, used when no scenario is running. */
  profile: SimProfile;
  presetName: string | null;
  scenario: { def: Scenario; startedAt: number } | null;
  stats: SimStats;
}

const freshStats = (): SimStats => ({
  requests: 0,
  delayed: 0,
  totalDelayMs: 0,
  failures: 0,
  timeouts: 0,
  disconnects: 0,
});

export interface SimSessionView {
  id: string;
  seed: number;
  presetName: string | null;
  profile: SimProfile;
  scenario: (ScenarioPosition & { name: string; elapsedMs: number; durationMs: number }) | null;
  stats: SimStats;
}

/**
 * In-memory simulation sessions. Each one has its own seeded RNG, so a scenario replayed with the
 * same seed and the same request sequence injects the same faults. Sessions are isolated, so the
 * benchmark and the live app don't affect each other.
 */
export class SimSessionStore {
  private readonly sessions = new Map<string, SimSession>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxSessions = 500,
    private readonly idleMs = 60 * 60 * 1000,
  ) {}

  create(seed?: number): SimSession {
    this.evict();
    const s = seed ?? Math.floor(Math.random() * 2 ** 31);
    const session: SimSession = {
      id: randomUUID(),
      createdAt: this.now(),
      lastSeen: this.now(),
      seed: s,
      rng: createRng(s),
      profile: { ...SIM_PRESETS.normal },
      presetName: 'normal',
      scenario: null,
      stats: freshStats(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  get(id: string): SimSession | undefined {
    const s = this.sessions.get(id);
    if (s) s.lastSeen = this.now();
    return s;
  }

  delete(id: string): boolean {
    return this.sessions.delete(id);
  }

  setProfile(session: SimSession, profile: SimProfile, presetName: string | null): void {
    session.profile = { ...profile };
    session.presetName = presetName;
    session.scenario = null;
  }

  startScenario(session: SimSession, def: Scenario, seed?: number): void {
    if (seed !== undefined) {
      session.seed = seed;
      session.rng = createRng(seed);
    }
    session.scenario = { def, startedAt: this.now() };
    session.presetName = null;
    session.stats = freshStats();
  }

  reset(session: SimSession): void {
    this.setProfile(session, SIM_PRESETS.normal, 'normal');
    session.rng = createRng(session.seed);
    session.stats = freshStats();
  }

  /** The profile in force right now (scenario timeline or static profile). */
  currentProfile(session: SimSession): SimProfile {
    if (!session.scenario) return session.profile;
    return profileAt(session.scenario.def, this.now() - session.scenario.startedAt).profile;
  }

  view(session: SimSession): SimSessionView {
    let scenario: SimSessionView['scenario'] = null;
    if (session.scenario) {
      const elapsedMs = this.now() - session.scenario.startedAt;
      scenario = {
        ...profileAt(session.scenario.def, elapsedMs),
        name: session.scenario.def.name,
        elapsedMs,
        durationMs: scenarioDuration(session.scenario.def),
      };
    }
    return {
      id: session.id,
      seed: session.seed,
      presetName: session.presetName,
      profile: this.currentProfile(session),
      scenario,
      stats: { ...session.stats },
    };
  }

  get size(): number {
    return this.sessions.size;
  }

  private evict(): void {
    const cutoff = this.now() - this.idleMs;
    for (const [id, s] of this.sessions) if (s.lastSeen < cutoff) this.sessions.delete(id);
    while (this.sessions.size >= this.maxSessions) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.lastSeen - b.lastSeen)[0];
      if (!oldest) break;
      this.sessions.delete(oldest.id);
    }
  }
}
