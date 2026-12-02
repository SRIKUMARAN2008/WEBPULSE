import type { NetworkMode } from '@webpulse/core';
import type { AppEvent, HistoryPoint } from '../stores/app';

/**
 * The official example's response to "degradation likely within 15 seconds", step by step:
 * download required resources, queue non-critical requests, compress future payloads, switch to
 * offline-first. Reconstructed from the per-second history and the event log, so it survives
 * navigation and shows what actually happened rather than what the policy promises.
 */
export type PlaybookStepId = 'download' | 'queue' | 'compress' | 'offline';

export interface PlaybookStep {
  id: PlaybookStepId;
  /** When the step first happened in this episode (ms), or null if it has not. */
  at: number | null;
  /** The event that shows it, for the UI. */
  detail: string | null;
}

export interface PlaybookEpisode {
  /** First second of the episode: the forecast or the mode first raised the alarm. */
  start: number;
  /** Last alarmed second. Equals the newest history point while the episode is live. */
  end: number;
  live: boolean;
  /** Forecast risk when the episode started (null if the mode raised it before a forecast). */
  startRisk: number | null;
  /** First second a request actually failed in this episode, or null if none did. */
  firstFailureAt: number | null;
  steps: PlaybookStep[];
}

/** Forecast risk that starts an episode; matches the policy's prefetch threshold. */
export const WARNING_RISK = 0.4;

const ALARM_MODES: ReadonlySet<NetworkMode> = new Set([
  'DEGRADED',
  'CRITICAL',
  'OFFLINE',
  'RECOVERING',
]);

const alarmed = (p: HistoryPoint) =>
  (p.risk !== null && p.risk >= WARNING_RISK) || ALARM_MODES.has(p.mode);

const MATCHERS: Record<PlaybookStepId, (e: AppEvent) => boolean> = {
  download: (e) => e.kind === 'prefetch',
  queue: (e) =>
    e.kind === 'adaptation' &&
    /^(Queued|Deferred) |^Background requests deferred|^Only essential requests/.test(e.message),
  compress: (e) =>
    e.kind === 'adaptation' &&
    /^Sync payloads gzip-compressed|^Compressed sync payload/.test(e.message),
  offline: (e) => e.kind === 'transition' && /→ (CRITICAL|OFFLINE):/.test(e.message),
};

export const STEP_ORDER: PlaybookStepId[] = ['download', 'queue', 'compress', 'offline'];

/** Events this long before the first alarmed second still count (the evaluation is per second). */
const SLACK_MS = 1_500;
/** Alarms separated by less quiet time than this are one episode. */
export const MERGE_GAP_MS = 10_000;

/**
 * Finds the most recent alarm episode in the history (oldest first) and matches each playbook
 * step to the first event (newest first, as the store keeps them) inside it.
 */
export function latestEpisode(
  history: readonly HistoryPoint[],
  events: readonly AppEvent[],
): PlaybookEpisode | null {
  const last = history.findLastIndex(alarmed);
  if (last < 0) return null;
  // Risk hovering around the threshold flickers in and out of alarm: quiet gaps shorter than
  // MERGE_GAP_MS belong to the same episode, so its prefetch is not lost to an earlier one.
  let first = last;
  for (let i = last - 1; i >= 0; i--) {
    const p = history[i] as HistoryPoint;
    if (alarmed(p)) first = i;
    else if ((history[first] as HistoryPoint).t - p.t > MERGE_GAP_MS) break;
  }

  const episode = history.slice(first, last + 1);
  const head = episode[0] as HistoryPoint;
  const start = head.t;
  const live = last === history.length - 1;
  // A finished episode owns events up to the next quiet second.
  const end = (episode[episode.length - 1] as HistoryPoint).t;
  const until = live ? Infinity : (history[last + 1]?.t ?? end);

  const failed = episode.find((p) => p.failureRate > 0 || p.mode === 'OFFLINE');
  const firstFailureAt = failed?.t ?? null;

  const inside = events.filter((e) => e.t >= start - SLACK_MS && e.t <= until);
  const steps = STEP_ORDER.map((id): PlaybookStep => {
    let hit: AppEvent | null = null;
    for (const e of inside) if (MATCHERS[id](e) && (!hit || e.t < hit.t)) hit = e;
    return { id, at: hit?.t ?? null, detail: hit?.message ?? null };
  });

  return {
    start,
    end,
    live,
    startRisk: head.risk,
    firstFailureAt,
    steps,
  };
}

/** "+3.2 s" relative to the episode start. */
export function formatOffset(at: number, start: number): string {
  const s = Math.max(0, at - start) / 1000;
  return `+${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
}
