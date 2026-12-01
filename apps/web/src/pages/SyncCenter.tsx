import type { Entity, EntityType, QueuedOp } from '@webpulse/core';
import { useMemo, useState } from 'react';
import { Card, fmtAgo } from '../components/ui';
import { editOnAnotherDevice, resolveConflict, retryOp, syncTick } from '../lib/sync';
import { logEvent, useApp } from '../stores/app';

interface ConflictGroup {
  entityType: EntityType;
  entityId: string;
  ops: QueuedOp[];
  serverEntity: Entity | null;
  status: 'conflict' | 'failed';
}

function groupProblems(ops: QueuedOp[]): ConflictGroup[] {
  const groups = new Map<string, ConflictGroup>();
  for (const op of ops) {
    if (op.status === 'acked' || op.status === 'discarded') continue;
    const key = `${op.entityType}:${op.entityId}`;
    const g = groups.get(key);
    if (op.status === 'conflict' || op.status === 'failed') {
      if (g) {
        g.ops.push(op);
        if (op.serverEntity) g.serverEntity = op.serverEntity;
        if (op.status === 'conflict') g.status = 'conflict';
      } else {
        groups.set(key, {
          entityType: op.entityType,
          entityId: op.entityId,
          ops: [op],
          serverEntity: op.serverEntity,
          status: op.status,
        });
      }
    } else if (g) {
      g.ops.push(op); // pending ops held behind the conflict
    }
  }
  return [...groups.values()];
}

const fieldsOf = (e: Record<string, unknown> | null | undefined, type: EntityType) =>
  e
    ? type === 'task'
      ? { title: e.title, done: e.done, priority: e.priority }
      : { title: e.title, body: e.body }
    : null;

function report(action: string) {
  return (err: unknown) =>
    logEvent('warning', `${action} failed: ${err instanceof Error ? err.message : String(err)}`);
}

function ConflictCard({ group }: { group: ConflictGroup }) {
  const tasks = useApp((s) => s.tasks);
  const notes = useApp((s) => s.notes);
  const local = (group.entityType === 'task' ? tasks : notes).find((e) => e.id === group.entityId);
  const mine = fieldsOf(local as unknown as Record<string, unknown>, group.entityType);
  const theirs = fieldsOf(
    group.serverEntity as unknown as Record<string, unknown>,
    group.entityType,
  );
  const [merging, setMerging] = useState(false);
  const [mergeTitle, setMergeTitle] = useState(String(mine?.title ?? theirs?.title ?? ''));
  const [mergeBody, setMergeBody] = useState(() => {
    const a = String(theirs?.body ?? '');
    const b = String(mine?.body ?? '');
    return a === b ? a : `${a}\n\n--- my version ---\n${b}`;
  });
  const lastError = group.ops.find((o) => o.lastError)?.lastError;
  const run = (kind: 'keep-mine' | 'keep-server') =>
    resolveConflict(group.entityType, group.entityId, { kind }).catch(report('Resolve'));

  return (
    <li className="rounded-md border border-mode-critical/40 p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded bg-mode-critical/15 px-1.5 py-0.5 text-xs font-semibold text-mode-critical">
          {group.status === 'conflict' ? 'conflict' : 'rejected'}
        </span>
        <span className="font-medium">
          {String(mine?.title ?? theirs?.title ?? group.entityId)}
        </span>
        <span className="text-muted">
          {group.entityType} · {group.ops.length} local change(s) held
        </span>
      </div>
      {lastError && <p className="mt-1 text-xs text-muted">{lastError}</p>}
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <div className="card-title mb-1">On this device</div>
          <pre className="num overflow-auto whitespace-pre-wrap rounded bg-bg p-2 text-xs">
            {mine ? JSON.stringify(mine, null, 2) : '(deleted here)'}
          </pre>
        </div>
        <div>
          <div className="card-title mb-1">
            On the server {group.serverEntity ? `(v${group.serverEntity.version})` : ''}
          </div>
          <pre className="num overflow-auto whitespace-pre-wrap rounded bg-bg p-2 text-xs">
            {theirs
              ? JSON.stringify(theirs, null, 2)
              : group.status === 'failed'
                ? '(not on the server)'
                : '(deleted on the server)'}
          </pre>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn btn-sm btn-primary" onClick={() => void run('keep-mine')}>
          Keep mine
        </button>
        <button className="btn btn-sm" onClick={() => void run('keep-server')}>
          {group.status === 'failed' && !group.serverEntity
            ? 'Discard my change'
            : 'Keep server version'}
        </button>
        {group.entityType === 'note' && theirs && (
          <button
            className="btn btn-sm"
            aria-expanded={merging}
            onClick={() => setMerging((m) => !m)}
          >
            Merge manually
          </button>
        )}
        {group.status === 'failed' &&
          group.ops
            .filter((o) => o.status === 'failed')
            .map((o) => (
              <button
                key={o.opId}
                className="btn btn-sm"
                onClick={() => retryOp(o.opId).catch(report('Retry'))}
              >
                Retry {o.type}
              </button>
            ))}
      </div>
      {merging && (
        <div className="mt-3 space-y-2">
          <input
            className="w-full"
            value={mergeTitle}
            aria-label="Merged title"
            onChange={(e) => setMergeTitle(e.target.value)}
          />
          <textarea
            className="block w-full"
            rows={6}
            value={mergeBody}
            aria-label="Merged body"
            onChange={(e) => setMergeBody(e.target.value)}
          />
          <button
            className="btn btn-sm btn-primary"
            disabled={!mergeTitle.trim()}
            onClick={() =>
              resolveConflict(group.entityType, group.entityId, {
                kind: 'merge',
                payload: { title: mergeTitle.trim(), body: mergeBody },
              }).catch(report('Merge'))
            }
          >
            Save merged note
          </button>
        </div>
      )}
    </li>
  );
}

function DemoConflict() {
  const tasks = useApp((s) => s.tasks);
  const notes = useApp((s) => s.notes);
  const items = [
    ...notes
      .filter((n) => n.syncedVersion > 0)
      .map((n) => ({ type: 'note' as const, id: n.id, title: n.title })),
    ...tasks
      .filter((t) => t.syncedVersion > 0)
      .map((t) => ({ type: 'task' as const, id: t.id, title: t.title })),
  ];
  const [choice, setChoice] = useState('');
  const picked = items.find((i) => i.id === choice) ?? items[0];
  return (
    <Card title="Demo: create a conflict">
      <p className="text-sm text-muted">
        Conflicts need two devices. This button changes the selected item directly on the server,
        the way another device would. Before pressing it, edit the same item here while disconnected
        (Simulation Lab → Disconnect), or edit it right after, before the next sync.
      </p>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-faint">Create and sync a task or note first.</p>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            aria-label="Item to change on another device"
            value={picked?.id}
            onChange={(e) => setChoice(e.target.value)}
          >
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.type}: {i.title}
              </option>
            ))}
          </select>
          <button
            className="btn"
            onClick={() =>
              picked &&
              editOnAnotherDevice(
                picked.type,
                picked.id,
                picked.type === 'note'
                  ? { body: `Edited on another device at ${new Date().toLocaleTimeString()}` }
                  : { title: `${picked.title} (other device)` },
              ).catch(report('Remote edit'))
            }
          >
            Edit on another device
          </button>
        </div>
      )}
    </Card>
  );
}

function OpTable({ ops, empty }: { ops: QueuedOp[]; empty: string }) {
  if (ops.length === 0) return <p className="text-sm text-faint">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th className="py-1 pr-3 font-medium">Op</th>
            <th className="py-1 pr-3 font-medium">Item</th>
            <th className="py-1 pr-3 font-medium">Base</th>
            <th className="py-1 pr-3 font-medium">Status</th>
            <th className="py-1 pr-3 font-medium">Retries</th>
            <th className="py-1 pr-3 font-medium">Created</th>
            <th className="py-1 font-medium">Note</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {ops.map((op) => (
            <tr key={op.opId}>
              <td className="py-1.5 pr-3">{op.type}</td>
              <td className="num py-1.5 pr-3 text-xs" title={op.entityId}>
                {op.entityType} {op.entityId.slice(0, 8)}
              </td>
              <td className="num py-1.5 pr-3">v{op.baseVersion}</td>
              <td className="py-1.5 pr-3">{op.status}</td>
              <td className="num py-1.5 pr-3">{op.retryCount}</td>
              <td className="py-1.5 pr-3 text-muted">{fmtAgo(op.createdAt)}</td>
              <td className="py-1.5 text-xs text-muted">
                {op.replayed ? 'acked on replay (no duplicate)' : (op.lastError ?? '')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SyncCenter() {
  const ops = useApp((s) => s.ops);
  const sync = useApp((s) => s.sync);
  const problems = useMemo(() => groupProblems(ops), [ops]);
  const queued = ops.filter((o) => o.status === 'pending' || o.status === 'inflight');
  const recent = ops
    .filter((o) => o.status === 'acked')
    .slice(-25)
    .reverse();
  const c = sync.counts;
  return (
    <div className="space-y-4">
      <Card
        title="Sync Center"
        aside={
          <button className="btn btn-sm" onClick={() => syncTick(true).catch(report('Sync'))}>
            Sync now
          </button>
        }
      >
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span>
            <b className="num">{c.pending + c.inflight}</b>{' '}
            <span className="text-muted">queued</span>
          </span>
          <span>
            <b className="num">{c.conflict}</b> <span className="text-muted">in conflict</span>
          </span>
          <span>
            <b className="num">{c.failed}</b> <span className="text-muted">rejected</span>
          </span>
          <span>
            <b className="num">{c.acked}</b>{' '}
            <span className="text-muted">acknowledged (kept for review)</span>
          </span>
          <span className="text-muted">last success {fmtAgo(sync.lastSuccessAt)}</span>
        </div>
        <p className="mt-2 text-xs text-faint">
          Every change has a unique operation id. If a response is lost and the change is sent
          again, the server answers from its idempotency record instead of applying it twice.
          Conflicting changes are never overwritten silently: they wait here for your decision.
        </p>
      </Card>

      <Card title={`Needs attention (${problems.length})`}>
        {problems.length === 0 ? (
          <p className="text-sm text-faint">No conflicts or rejected changes.</p>
        ) : (
          <ul className="space-y-3">
            {problems.map((g) => (
              <ConflictCard
                key={`${g.entityType}:${g.entityId}:${g.ops.map((o) => o.opId).join()}`}
                group={g}
              />
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={`Queue (${queued.length})`}>
          <OpTable ops={queued} empty="Nothing waiting to sync." />
        </Card>
        <DemoConflict />
      </div>

      <Card title="Recently acknowledged">
        <OpTable ops={recent} empty="No acknowledged changes yet." />
      </Card>
    </div>
  );
}
