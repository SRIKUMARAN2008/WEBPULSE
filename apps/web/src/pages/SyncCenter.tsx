import type { Entity, EntityType, QueuedOp } from '@webpulse/core';
import {
  AlertTriangle,
  CheckCheck,
  CircleCheck,
  Fingerprint,
  GitMerge,
  History,
  Inbox,
  Laptop,
  ListOrdered,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Card, EmptyState, fmtAgo, Metric, PageHeader } from '../components/ui';
import { editOnAnotherDevice, resolveConflict, retryOp, syncTick } from '../lib/sync';
import { reportError, syncFeedback, toast } from '../components/toast';
import { useApp } from '../stores/app';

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

const report = reportError;

const RESOLVED: Record<'keep-mine' | 'keep-server' | 'merge', string> = {
  'keep-mine': 'Kept your version',
  'keep-server': 'Kept the server version',
  merge: 'Merged note saved',
};

const show = (v: unknown) =>
  v === undefined ? '—' : typeof v === 'string' ? v : JSON.stringify(v);

/** Side-by-side, field-by-field comparison; differing fields are highlighted. */
function Diff({
  mine,
  theirs,
  mineEmpty,
  theirsEmpty,
  serverVersion,
}: {
  mine: Record<string, unknown> | null;
  theirs: Record<string, unknown> | null;
  mineEmpty: string;
  theirsEmpty: string;
  serverVersion?: number;
}) {
  const keys = Object.keys(mine ?? theirs ?? {});
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-2">
      {[
        { label: 'On this device', icon: Laptop, data: mine, other: theirs, empty: mineEmpty },
        {
          label: `On the server${serverVersion ? ` (v${serverVersion})` : ''}`,
          icon: Server,
          data: theirs,
          other: mine,
          empty: theirsEmpty,
        },
      ].map((side) => (
        <div key={side.label} className="min-w-0 rounded-xl border border-line bg-bg/50">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <side.icon className="h-3.5 w-3.5 text-faint" aria-hidden />
            <span className="card-title">{side.label}</span>
          </div>
          {side.data ? (
            <dl className="divide-y divide-line/60 text-xs">
              {keys.map((k) => {
                const differs = show(side.data?.[k]) !== show(side.other?.[k]);
                return (
                  <div
                    key={k}
                    className={`grid grid-cols-[5rem_1fr] gap-2 px-3 py-2 ${differs ? 'bg-mode-degraded/[0.07]' : ''}`}
                  >
                    <dt className="font-mono text-faint">{k}</dt>
                    <dd
                      className={`num min-w-0 whitespace-pre-wrap break-words ${differs ? 'text-mode-degraded' : 'text-ink'}`}
                    >
                      {show(side.data?.[k])}
                    </dd>
                  </div>
                );
              })}
            </dl>
          ) : (
            <p className="px-3 py-3 text-xs italic text-faint">{side.empty}</p>
          )}
        </div>
      ))}
    </div>
  );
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
    resolveConflict(group.entityType, group.entityId, { kind })
      .then(() => toast(RESOLVED[kind], { body: 'It syncs on the next push.' }))
      .catch(report('Resolve'));

  return (
    <li className="rounded-2xl border border-mode-critical/30 bg-mode-critical/[0.03] p-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="chip border-mode-critical/40 bg-mode-critical/10 text-mode-critical">
          <AlertTriangle className="h-3 w-3" aria-hidden />
          {group.status === 'conflict' ? 'conflict' : 'rejected'}
        </span>
        <span className="font-medium">
          {String(mine?.title ?? theirs?.title ?? group.entityId)}
        </span>
        <span className="text-xs text-muted">
          {group.entityType} · {group.ops.length} local change(s) held
        </span>
      </div>
      {lastError && <p className="mt-1.5 text-xs text-muted">{lastError}</p>}
      <Diff
        mine={mine}
        theirs={theirs}
        mineEmpty="(deleted here)"
        theirsEmpty={group.status === 'failed' ? '(not on the server)' : '(deleted on the server)'}
        serverVersion={group.serverEntity?.version}
      />
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-sm btn-primary" onClick={() => void run('keep-mine')}>
          <Laptop className="h-3.5 w-3.5" aria-hidden />
          Keep mine
        </button>
        <button className="btn btn-sm" onClick={() => void run('keep-server')}>
          <Server className="h-3.5 w-3.5" aria-hidden />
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
            <GitMerge className="h-3.5 w-3.5" aria-hidden />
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
        <div className="mt-4 space-y-2 border-t border-line pt-4">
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
              })
                .then(() => toast(RESOLVED.merge, { body: 'It syncs on the next push.' }))
                .catch(report('Merge'))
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
    <Card title="Demo: create a conflict" icon={Smartphone}>
      <p className="text-sm text-muted">
        Conflicts need two devices. This button changes the selected item directly on the server,
        the way another device would. Before pressing it, edit the same item here while disconnected
        (Simulation Lab → Disconnect), or edit it right after, before the next sync.
      </p>
      {items.length === 0 ? (
        <div className="mt-4">
          <EmptyState icon={Inbox} title="Nothing synced yet">
            Create and sync a task or note first.
          </EmptyState>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <select
            className="min-w-0 flex-1"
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
              )
                .then(() =>
                  toast('Changed on the server', {
                    tone: 'info',
                    body: 'Now edit the same item here to create a conflict.',
                  }),
                )
                .catch(report('Remote edit'))
            }
          >
            <Smartphone className="h-4 w-4" aria-hidden />
            Edit on another device
          </button>
        </div>
      )}
    </Card>
  );
}

const STATUS_CHIP: Record<string, string> = {
  pending: 'border-mode-degraded/35 bg-mode-degraded/10 text-mode-degraded',
  inflight: 'border-mode-stable/35 bg-mode-stable/10 text-mode-stable',
  acked: 'border-mode-healthy/35 bg-mode-healthy/10 text-mode-healthy',
  failed: 'border-mode-critical/35 bg-mode-critical/10 text-mode-critical',
  conflict: 'border-mode-critical/35 bg-mode-critical/10 text-mode-critical',
  discarded: 'border-line text-muted',
};

function OpTable({ ops, empty }: { ops: QueuedOp[]; empty: string }) {
  if (ops.length === 0)
    return (
      <EmptyState icon={CircleCheck} title={empty}>
        Changes appear here as they move through the queue.
      </EmptyState>
    );
  return (
    <div className="scroll-thin overflow-x-auto">
      <table className="data-table min-w-[36rem]">
        <thead>
          <tr>
            <th>Op</th>
            <th>Item</th>
            <th>Base</th>
            <th>Status</th>
            <th>Retries</th>
            <th>Created</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          {ops.map((op) => (
            <tr key={op.opId}>
              <td className="font-medium">{op.type}</td>
              <td className="num text-xs text-muted" title={op.entityId}>
                {op.entityType} {op.entityId.slice(0, 8)}
              </td>
              <td className="num">v{op.baseVersion}</td>
              <td>
                <span className={`chip ${STATUS_CHIP[op.status] ?? ''}`}>{op.status}</span>
              </td>
              <td className="num">{op.retryCount}</td>
              <td className="text-muted">{fmtAgo(op.createdAt)}</td>
              <td className="text-xs text-muted">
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
    <>
      <PageHeader
        eyebrow="Work · sync queue"
        title="Sync Center"
        description={
          <>
            Every change carries a unique operation id, so a retried request is never applied twice.
            Conflicting edits are never overwritten silently: they wait here for you. Last success{' '}
            {fmtAgo(sync.lastSuccessAt)}.
          </>
        }
        actions={
          <button
            className="btn btn-primary"
            onClick={() =>
              syncTick(true)
                .then(() => syncFeedback(useApp.getState().sync.unsettled))
                .catch(report('Sync'))
            }
          >
            <RefreshCw className="h-4 w-4" aria-hidden />
            Sync now
          </button>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric
          icon={ListOrdered}
          label="Queued"
          value={c.pending + c.inflight}
          tone={c.pending + c.inflight ? 'text-mode-degraded' : ''}
        />
        <Metric
          icon={AlertTriangle}
          label="In conflict"
          value={c.conflict}
          tone={c.conflict ? 'text-mode-critical' : ''}
        />
        <Metric
          icon={ShieldCheck}
          label="Rejected"
          value={c.failed}
          tone={c.failed ? 'text-mode-critical' : ''}
        />
        <Metric icon={CheckCheck} label="Acknowledged" value={c.acked} tone="text-mode-healthy" />
      </div>

      <div className="stagger space-y-4">
        <Card title={`Needs attention (${problems.length})`} icon={Fingerprint}>
          {problems.length === 0 ? (
            <EmptyState icon={CircleCheck} title="No conflicts or rejected changes">
              Everything on this device agrees with the server.
            </EmptyState>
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
          <Card title={`Queue (${queued.length})`} icon={ListOrdered}>
            <OpTable ops={queued} empty="Nothing waiting to sync" />
          </Card>
          <DemoConflict />
        </div>

        <Card title="Recently acknowledged" icon={History}>
          <OpTable ops={recent} empty="No acknowledged changes yet" />
        </Card>
      </div>
    </>
  );
}
