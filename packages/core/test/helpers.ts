import type { Sample } from '../src/types.js';

export const ok = (t: number, latencyMs: number): Sample => ({
  t,
  latencyMs,
  ok: true,
  timeout: false,
  kind: 'probe',
});

export const fail = (t: number, timeout = false): Sample => ({
  t,
  latencyMs: null,
  ok: false,
  timeout,
  kind: 'probe',
});

/** One sample per `everyMs` from `start` to `end` (exclusive), latency from `fn`. */
export function series(
  start: number,
  end: number,
  everyMs: number,
  fn: (t: number, i: number) => Sample,
): Sample[] {
  const out: Sample[] = [];
  for (let t = start, i = 0; t < end; t += everyMs, i++) out.push(fn(t, i));
  return out;
}
