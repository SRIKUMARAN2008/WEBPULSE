import { createRng, type Rng } from '../rng.js';
import type { TaskFields } from '../schemas.js';

/** One user action in the scripted workload. */
export interface Intent {
  /** Offset from the start of the run (ms). */
  at: number;
  type: 'create' | 'update' | 'delete';
  entityId: string;
  /** Full fields for create, changed fields for update, empty for delete. */
  fields: Partial<TaskFields>;
}

export interface ExpectedEntity {
  fields: TaskFields;
  deleted: boolean;
  /** Number of intended writes on this entity = the server version if each applied once. */
  writes: number;
}

export function uuidFromRng(rng: Rng): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(rng() * 16).toString(16));
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/**
 * A deterministic task workload: one write every `intervalMs` for `durationMs`. Roughly 45 %
 * creates, 45 % updates, 10 % deletes of live tasks. The same seed gives the same intents, so the
 * baseline and WebPulse are asked to do exactly the same thing.
 */
export function generateWorkload(seed: number, durationMs: number, intervalMs: number): Intent[] {
  const rng = createRng(seed ^ 0x5eed);
  const live: string[] = [];
  const intents: Intent[] = [];
  let n = 0;
  for (let at = 0; at < durationMs; at += intervalMs) {
    const r = rng();
    n++;
    if (live.length === 0 || r < 0.45) {
      const id = uuidFromRng(rng);
      live.push(id);
      intents.push({
        at,
        type: 'create',
        entityId: id,
        fields: { title: `Task ${n}`, done: false, priority: rng() < 0.2 ? 'high' : 'normal' },
      });
    } else if (r < 0.9) {
      const id = live[Math.floor(rng() * live.length)]!;
      intents.push({
        at,
        type: 'update',
        entityId: id,
        fields: rng() < 0.5 ? { done: rng() < 0.7 } : { title: `Task ${n} (edited)` },
      });
    } else {
      const idx = Math.floor(rng() * live.length);
      const id = live[idx]!;
      live.splice(idx, 1);
      intents.push({ at, type: 'delete', entityId: id, fields: {} });
    }
  }
  return intents;
}

/** The final state the user intended: every intent applied once, in order. */
export function expectedState(intents: readonly Intent[]): Map<string, ExpectedEntity> {
  const state = new Map<string, ExpectedEntity>();
  for (const it of intents) {
    const cur = state.get(it.entityId);
    if (it.type === 'create') {
      state.set(it.entityId, {
        fields: { title: 'Untitled task', done: false, priority: 'normal', ...it.fields },
        deleted: false,
        writes: 1,
      });
    } else if (cur) {
      cur.writes++;
      if (it.type === 'delete') cur.deleted = true;
      else cur.fields = { ...cur.fields, ...it.fields };
    }
  }
  return state;
}
