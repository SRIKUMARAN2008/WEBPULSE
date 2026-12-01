import type { Rng } from '../rng.js';

export interface BackoffConfig {
  baseMs: number;
  maxMs: number;
  factor: number;
}

export const DEFAULT_BACKOFF: BackoffConfig = { baseMs: 500, maxMs: 30_000, factor: 2 };

/**
 * Exponential backoff with "equal jitter": half of the capped exponential delay is fixed and
 * the other half is random, so retries spread out but never fire immediately.
 * `attempt` is 0 for the first retry.
 */
export function backoffDelay(
  attempt: number,
  rng: Rng = Math.random,
  config: BackoffConfig = DEFAULT_BACKOFF,
): number {
  if (attempt < 0 || !Number.isFinite(attempt)) {
    throw new RangeError(`attempt must be >= 0, got ${attempt}`);
  }
  const capped = Math.min(config.maxMs, config.baseMs * config.factor ** attempt);
  return Math.round(capped / 2 + rng() * (capped / 2));
}
