import type { NetworkMode } from '@webpulse/core';
import { describe, expect, it } from 'vitest';
import { formatOffset, latestEpisode } from '../src/lib/playbook';
import type { AppEvent, EventKind, HistoryPoint } from '../src/stores/app';

const point = (
  t: number,
  mode: NetworkMode,
  risk: number | null,
  failureRate = 0,
): HistoryPoint => ({
  t,
  latencyMs: 100,
  p50LatencyMs: 100,
  risk,
  confidence: 0.8,
  mode,
  failureRate,
  timeoutRate: 0,
  simulated: true,
});

let id = 0;
const event = (t: number, kind: EventKind, message: string): AppEvent => ({
  id: ++id,
  t,
  kind,
  message,
});

/** The store keeps events newest first. */
const newestFirst = (xs: AppEvent[]) => [...xs].sort((a, b) => b.t - a.t);

describe('latestEpisode', () => {
  it('is null while nothing has raised an alarm', () => {
    const history = [point(0, 'HEALTHY', 0.1), point(1000, 'HEALTHY', 0.2)];
    expect(latestEpisode(history, [])).toBeNull();
  });

  it('times each proactive step against the first failure', () => {
    const history = [
      point(0, 'HEALTHY', 0.1),
      point(1000, 'HEALTHY', 0.5), // forecast warns
      point(2000, 'DEGRADED', 0.7),
      point(3000, 'CRITICAL', 0.9),
      point(4000, 'OFFLINE', 0.9, 1), // the network actually fails
    ];
    const events = newestFirst([
      event(-1000, 'prefetch', 'Prefetched 3 resources (older episode)'), // before the slack
      event(1800, 'prefetch', 'Prefetched 16 resources (228.5 KB media) in 800 ms'),
      event(2000, 'adaptation', 'Background requests deferred'),
      event(2100, 'adaptation', 'Queued background request /api/media in DEGRADED'),
      event(2000, 'adaptation', 'Sync payloads gzip-compressed'),
      event(3000, 'transition', 'DEGRADED → CRITICAL: forecast risk 90%'),
    ]);
    const ep = latestEpisode(history, events)!;
    expect(ep.start).toBe(1000);
    expect(ep.live).toBe(true);
    expect(ep.startRisk).toBe(0.5);
    expect(ep.firstFailureAt).toBe(4000);
    expect(Object.fromEntries(ep.steps.map((s) => [s.id, s.at]))).toEqual({
      download: 1800,
      queue: 2000,
      compress: 2000,
      offline: 3000,
    });
  });

  it('reports a finished episode and steps that never ran', () => {
    const history = [
      point(0, 'HEALTHY', 0.6),
      point(1000, 'STABLE', 0.45),
      point(2000, 'HEALTHY', 0.1),
      point(3000, 'HEALTHY', 0.1),
    ];
    const ep = latestEpisode(history, [event(200, 'prefetch', 'Prefetched 4 resources')])!;
    expect(ep.live).toBe(false);
    expect(ep.firstFailureAt).toBeNull();
    expect(ep.steps.find((s) => s.id === 'download')?.at).toBe(200);
    expect(ep.steps.find((s) => s.id === 'offline')?.at).toBeNull();
  });

  it('picks the most recent episode', () => {
    const history = [
      point(0, 'DEGRADED', 0.7),
      point(1000, 'HEALTHY', 0.1),
      point(20_000, 'HEALTHY', 0.1),
      point(21_000, 'HEALTHY', 0.5),
    ];
    expect(latestEpisode(history, [])?.start).toBe(21_000);
  });

  it('joins a warning that flickers below the threshold for a moment', () => {
    // Prefetch runs on the first crossing; the risk dips for two seconds, then rises for real.
    const history = [
      point(0, 'HEALTHY', 0.1),
      point(1000, 'HEALTHY', 0.45),
      point(2000, 'HEALTHY', 0.35),
      point(3000, 'HEALTHY', 0.38),
      point(4000, 'STABLE', 0.6),
      point(5000, 'DEGRADED', 0.85),
    ];
    const ep = latestEpisode(history, [event(1500, 'prefetch', 'Prefetched 16 resources')])!;
    expect(ep.start).toBe(1000);
    expect(ep.steps.find((s) => s.id === 'download')?.at).toBe(1500);
  });
});

describe('formatOffset', () => {
  it('shows tenths under 10 s and whole seconds above', () => {
    expect(formatOffset(3200, 1000)).toBe('+2.2 s');
    expect(formatOffset(16_400, 1000)).toBe('+15 s');
    expect(formatOffset(500, 1000)).toBe('+0.0 s');
  });
});
