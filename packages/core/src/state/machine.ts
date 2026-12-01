import { SEVERITY, type NetworkMode, type ObservedMode } from '../types.js';

export interface MachineConfig {
  /** Consecutive worse evaluations needed to escalate (OFFLINE is always immediate). */
  escalateAfter: number;
  /** Consecutive better evaluations needed to de-escalate. */
  deescalateAfter: number;
  /** Minimum time in a mode before de-escalating (ms). */
  cooldownMs: number;
  /** Consecutive good evaluations RECOVERING needs before leaving. */
  recoveryEvaluations: number;
  /**
   * Consecutive CRITICAL evaluations that send RECOVERING back to CRITICAL. Longer than the
   * 10 s short window, because failures from the outage stay in it after the network returns
   * and must not undo a recovery on their own. Losing connectivity again is still immediate.
   */
  recoveryRelapseAfter: number;
}

export const DEFAULT_MACHINE_CONFIG: MachineConfig = {
  escalateAfter: 2,
  deescalateAfter: 3,
  cooldownMs: 5_000,
  recoveryEvaluations: 3,
  recoveryRelapseAfter: 12,
};

export interface MachineState {
  mode: NetworkMode;
  /** When the current mode was entered (ms). */
  since: number;
  streakDirection: 'up' | 'down' | null;
  streakCount: number;
  /** Most severe observation within the current streak. */
  streakWorst: ObservedMode | null;
}

export interface Transition {
  from: NetworkMode;
  to: NetworkMode;
  at: number;
  reason: string;
}

export function initialMachineState(now: number, mode: NetworkMode = 'HEALTHY'): MachineState {
  return { mode, since: now, streakDirection: null, streakCount: 0, streakWorst: null };
}

const worse = (a: ObservedMode, b: ObservedMode | null): ObservedMode =>
  b === null || SEVERITY[a] >= SEVERITY[b] ? a : b;

function enter(
  state: MachineState,
  to: NetworkMode,
  now: number,
  reason: string,
): { state: MachineState; transition: Transition } {
  return {
    state: initialMachineState(now, to),
    transition: { from: state.mode, to, at: now, reason },
  };
}

function extendStreak(
  state: MachineState,
  direction: 'up' | 'down',
  observed: ObservedMode,
): MachineState {
  if (state.streakDirection === direction) {
    return {
      ...state,
      streakCount: state.streakCount + 1,
      streakWorst: worse(observed, state.streakWorst),
    };
  }
  return { ...state, streakDirection: direction, streakCount: 1, streakWorst: observed };
}

const resetStreak = (state: MachineState): MachineState => ({
  ...state,
  streakDirection: null,
  streakCount: 0,
  streakWorst: null,
});

/**
 * Advances the mode with hysteresis: escalation needs `escalateAfter` consecutive worse
 * evaluations; de-escalation needs a cooldown plus `deescalateAfter` better ones. Leaving
 * OFFLINE or CRITICAL always goes through RECOVERING, which only exits to HEALTHY or STABLE.
 */
export function step(
  state: MachineState,
  observed: ObservedMode,
  now: number,
  config: MachineConfig = DEFAULT_MACHINE_CONFIG,
): { state: MachineState; transition: Transition | null } {
  const cooledDown = now - state.since >= config.cooldownMs;

  if (observed === 'OFFLINE') {
    if (state.mode === 'OFFLINE') return { state: resetStreak(state), transition: null };
    return enter(state, 'OFFLINE', now, 'connectivity lost');
  }

  if (state.mode === 'OFFLINE') {
    return enter(state, 'RECOVERING', now, 'requests succeeding again');
  }

  if (state.mode === 'RECOVERING') {
    if (observed === 'CRITICAL') {
      const next = extendStreak(state, 'up', observed);
      if (next.streakCount >= config.recoveryRelapseAfter) {
        return enter(next, 'CRITICAL', now, 'network still failing during recovery');
      }
      return { state: next, transition: null };
    }
    if (observed === 'DEGRADED') {
      // Usually failures from the outage still inside the window: keep draining and validating.
      return { state: resetStreak(state), transition: null };
    }
    const next = extendStreak(state, 'down', observed);
    if (next.streakCount >= config.recoveryEvaluations && cooledDown) {
      const to = next.streakWorst ?? observed;
      return enter(next, to, now, `recovery validated over ${next.streakCount} evaluations`);
    }
    return { state: next, transition: null };
  }

  const current = state.mode as ObservedMode;
  const diff = SEVERITY[observed] - SEVERITY[current];

  if (diff === 0) return { state: resetStreak(state), transition: null };

  if (diff > 0) {
    const next = extendStreak(state, 'up', observed);
    if (next.streakCount >= config.escalateAfter) {
      return enter(next, observed, now, `${observed.toLowerCase()} conditions observed`);
    }
    return { state: next, transition: null };
  }

  const next = extendStreak(state, 'down', observed);
  if (next.streakCount >= config.deescalateAfter && cooledDown) {
    if (current === 'CRITICAL') {
      return enter(next, 'RECOVERING', now, 'conditions improving after critical');
    }
    const to = next.streakWorst ?? observed;
    return enter(next, to, now, `conditions improved to ${to.toLowerCase()}`);
  }
  return { state: next, transition: null };
}
