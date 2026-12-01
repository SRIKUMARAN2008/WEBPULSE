import type { ComputeLocation } from '@webpulse/core';
import { logEvent } from '../stores/app';
import { getPolicy, transport } from './context';
import { openWebPulseDb, type LocalNote, type LocalTask } from './db';
import { DeferredError, RequestError } from './transport';

export interface SearchStats {
  tasks: number;
  done: number;
  openHighPriority: number;
  notes: number;
}

export type SearchHit =
  | { entityType: 'task'; entity: Pick<LocalTask, 'id' | 'title' | 'done' | 'priority'> }
  | { entityType: 'note'; entity: Pick<LocalNote, 'id' | 'title' | 'body'> };

export interface SearchOutcome {
  computed: ComputeLocation;
  /** Why it ran locally even though the policy said server. */
  fallbackReason: string | null;
  results: SearchHit[];
  stats: SearchStats;
  tookMs: number;
}

/** The same search and statistics as /api/search, computed over IndexedDB. */
export async function searchLocal(
  q: string,
  limit = 50,
): Promise<Omit<SearchOutcome, 'fallbackReason'>> {
  const started = performance.now();
  const db = await openWebPulseDb();
  const [tasks, notes] = await Promise.all([db.getAll('tasks'), db.getAll('notes')]);
  const live = <T extends { deletedAt: string | null }>(xs: T[]) => xs.filter((x) => !x.deletedAt);
  const needle = q.trim().toLowerCase();
  const match = (s: string) => s.toLowerCase().includes(needle);
  const liveTasks = live(tasks);
  const liveNotes = live(notes);
  const results: SearchHit[] = [
    ...liveTasks
      .filter((t) => match(t.title))
      .slice(0, limit)
      .map((t) => ({ entityType: 'task' as const, entity: t })),
    ...liveNotes
      .filter((n) => match(n.title) || match(n.body))
      .slice(0, limit)
      .map((n) => ({ entityType: 'note' as const, entity: n })),
  ];
  return {
    computed: 'local',
    results,
    stats: {
      tasks: liveTasks.length,
      done: liveTasks.filter((t) => t.done).length,
      openHighPriority: liveTasks.filter((t) => !t.done && t.priority === 'high').length,
      notes: liveNotes.length,
    },
    tookMs: Math.round((performance.now() - started) * 100) / 100,
  };
}

/**
 * Computation location adapts: the server computes when the network is healthy; IndexedDB is
 * used when degraded or offline, or when the server call fails.
 */
export async function search(q: string): Promise<SearchOutcome> {
  const location = getPolicy()?.computeLocation ?? 'server';
  if (location === 'local') return { ...(await searchLocal(q)), fallbackReason: null };
  const started = performance.now();
  try {
    const res = await transport.json<Omit<SearchOutcome, 'fallbackReason' | 'tookMs'>>(
      `/api/search?q=${encodeURIComponent(q)}`,
      { priority: 'normal', timeoutMs: 4000 },
    );
    // Round trip as experienced by the user, not just the server's query time.
    return { ...res, fallbackReason: null, tookMs: Math.round(performance.now() - started) };
  } catch (err) {
    if (!(err instanceof RequestError) && !(err instanceof DeferredError)) throw err;
    logEvent('adaptation', `Server search failed (${err.message}); computed locally instead`);
    return { ...(await searchLocal(q)), fallbackReason: err.message };
  }
}
