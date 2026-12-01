import type { MediaQuality } from '@webpulse/core';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Card, fmtAgo } from '../components/ui';
import { formatBytes } from '../lib/context';
import type { LocalNote, LocalTask, MediaIndexItem } from '../lib/db';
import { loadImage, loadMediaIndex, type LoadedImage } from '../lib/media';
import { search, type SearchOutcome } from '../lib/search';
import { syncTick } from '../lib/sync';
import { DeferredError } from '../lib/transport';
import { createEntity, deleteEntity, updateEntity } from '../lib/workspace';
import { logEvent, opStatusByEntity, useApp } from '../stores/app';

type SyncBadge = 'pending' | 'conflict' | 'failed' | undefined;

function Badge({ status }: { status: SyncBadge }) {
  if (!status)
    return (
      <span className="text-xs text-mode-healthy" title="Saved on the server">
        synced
      </span>
    );
  const style =
    status === 'pending'
      ? 'bg-mode-degraded/15 text-mode-degraded'
      : 'bg-mode-critical/15 text-mode-critical';
  const label = status === 'pending' ? 'pending' : status === 'conflict' ? 'conflict' : 'rejected';
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${style}`}>{label}</span>;
}

function useErrorReporter() {
  return (action: string) => (err: unknown) =>
    logEvent('warning', `${action} failed: ${err instanceof Error ? err.message : String(err)}`);
}

function SyncStatus() {
  const sync = useApp((s) => s.sync);
  const policy = useApp((s) => s.policy);
  const [, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const report = useErrorReporter();
  const saved = sync.compression.raw - sync.compression.sent;
  return (
    <Card title="Sync">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span>
          <span className="num font-semibold">{sync.unsettled}</span>{' '}
          <span className="text-muted">waiting</span>
        </span>
        <span>
          <span className="num font-semibold">{sync.counts.acked}</span>{' '}
          <span className="text-muted">acked (recent)</span>
        </span>
        {sync.counts.conflict > 0 && (
          <span className="text-mode-critical">{sync.counts.conflict} conflict(s)</span>
        )}
        <span className="text-muted">last success {fmtAgo(sync.lastSuccessAt)}</span>
        <span className="text-muted">
          {policy?.syncPaused
            ? 'paused while offline'
            : policy
              ? `every ${policy.syncIntervalMs / 1000} s, batch ${policy.syncBatchSize}`
              : ''}
        </span>
        {sync.compression.requests > 0 && (
          <span className="text-muted">
            gzip saved {formatBytes(Math.max(0, saved))} over {sync.compression.requests} push(es)
          </span>
        )}
        {!sync.workspaceReady && (
          <span className="text-mode-degraded">
            Workspace not yet created on the server (needs a connection)
          </span>
        )}
        <button className="btn btn-sm ml-auto" onClick={() => syncTick(true).catch(report('Sync'))}>
          Sync now
        </button>
      </div>
      {sync.lastRun?.networkError && (
        <p className="mt-2 text-xs text-mode-critical">
          Last attempt: {sync.lastRun.networkError}. Changes are kept and retried with backoff.
        </p>
      )}
    </Card>
  );
}

function TaskRow({ task, status }: { task: LocalTask; status: SyncBadge }) {
  const [title, setTitle] = useState(task.title);
  const report = useErrorReporter();
  useEffect(() => setTitle(task.title), [task.title]);
  const saveTitle = () => {
    const t = title.trim();
    if (t && t !== task.title) updateEntity('task', task.id, { title: t }).catch(report('Rename'));
    else setTitle(task.title);
  };
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <input
        type="checkbox"
        className="h-4 w-4 accent-[var(--color-accent)]"
        checked={task.done}
        aria-label={`Mark "${task.title}" ${task.done ? 'not done' : 'done'}`}
        onChange={(e) =>
          updateEntity('task', task.id, { done: e.target.checked }).catch(report('Update'))
        }
      />
      <input
        className={`min-w-0 flex-1 border-transparent bg-transparent hover:border-line ${task.done ? 'text-muted line-through' : ''}`}
        value={title}
        maxLength={200}
        aria-label="Task title"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <select
        aria-label="Priority"
        value={task.priority}
        onChange={(e) =>
          updateEntity('task', task.id, {
            priority: e.target.value as LocalTask['priority'],
          }).catch(report('Update'))
        }
      >
        <option value="low">low</option>
        <option value="normal">normal</option>
        <option value="high">high</option>
      </select>
      <Badge status={status} />
      <button
        className="btn btn-sm"
        aria-label={`Delete "${task.title}"`}
        onClick={() => deleteEntity('task', task.id).catch(report('Delete'))}
      >
        Delete
      </button>
    </li>
  );
}

function Tasks({ statuses }: { statuses: Map<string, NonNullable<SyncBadge>> }) {
  const tasks = useApp((s) => s.tasks);
  const [title, setTitle] = useState('');
  const report = useErrorReporter();
  const add = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    // Clear immediately so fast typing starts a fresh title; restore it if the save fails.
    setTitle('');
    createEntity('task', { title: t }).catch((err: unknown) => {
      setTitle(t);
      report('Create task')(err);
    });
  };
  return (
    <Card title={`Tasks (${tasks.length})`}>
      <form onSubmit={add} className="flex gap-2">
        <input
          className="flex-1"
          placeholder="Add a task…"
          value={title}
          maxLength={200}
          aria-label="New task title"
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="btn btn-primary" type="submit" disabled={!title.trim()}>
          Add
        </button>
      </form>
      {tasks.length === 0 ? (
        <p className="mt-4 text-sm text-faint">
          No tasks yet. They save on this device first, so this works offline too.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} status={statuses.get(t.id)} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function NoteEditor({ note, status }: { note: LocalNote; status: SyncBadge }) {
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const report = useErrorReporter();
  useEffect(() => {
    setTitle(note.title);
    setBody(note.body);
  }, [note.title, note.body]);
  const save = () => {
    const patch: Partial<LocalNote> = {};
    if (title.trim() && title.trim() !== note.title) patch.title = title.trim();
    if (body !== note.body) patch.body = body;
    if (Object.keys(patch).length) updateEntity('note', note.id, patch).catch(report('Save note'));
  };
  return (
    <li className="space-y-2 py-3">
      <div className="flex items-center gap-2">
        <input
          className="min-w-0 flex-1 font-medium"
          value={title}
          maxLength={200}
          aria-label="Note title"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={save}
        />
        <Badge status={status} />
        <button
          className="btn btn-sm"
          aria-label={`Delete note "${note.title}"`}
          onClick={() => deleteEntity('note', note.id).catch(report('Delete'))}
        >
          Delete
        </button>
      </div>
      <textarea
        className="block w-full"
        rows={3}
        value={body}
        maxLength={20_000}
        aria-label="Note body"
        onChange={(e) => setBody(e.target.value)}
        onBlur={save}
      />
    </li>
  );
}

function Notes({ statuses }: { statuses: Map<string, NonNullable<SyncBadge>> }) {
  const notes = useApp((s) => s.notes);
  const report = useErrorReporter();
  return (
    <Card
      title={`Notes (${notes.length})`}
      aside={
        <button
          className="btn btn-sm btn-primary"
          onClick={() => createEntity('note', { title: 'New note' }).catch(report('Create note'))}
        >
          New note
        </button>
      }
    >
      {notes.length === 0 ? (
        <p className="text-sm text-faint">No notes yet. Edits save when you leave a field.</p>
      ) : (
        <ul className="divide-y divide-line">
          {notes.map((n) => (
            <NoteEditor key={n.id} note={n} status={statuses.get(n.id)} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function Search() {
  const [q, setQ] = useState('');
  const [result, setResult] = useState<SearchOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const report = useErrorReporter();
  const run = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    search(q)
      .then(setResult, report('Search'))
      .finally(() => setBusy(false));
  };
  return (
    <Card title="Search & stats">
      <form onSubmit={run} className="flex gap-2">
        <input
          className="flex-1"
          type="search"
          placeholder="Search tasks and notes"
          value={q}
          aria-label="Search text"
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      {result && (
        <div className="mt-3 space-y-2 text-sm">
          <p>
            <span
              className={`rounded px-1.5 py-0.5 text-xs font-semibold ${result.computed === 'server' ? 'bg-mode-stable/15 text-mode-stable' : 'bg-mode-degraded/15 text-mode-degraded'}`}
            >
              computed: {result.computed}
            </span>{' '}
            <span className="num text-muted">
              {result.tookMs} ms {result.computed === 'server' ? 'round trip' : 'on this device'}
            </span>
            {result.fallbackReason && (
              <span className="text-muted"> · server unavailable ({result.fallbackReason})</span>
            )}
          </p>
          <p className="text-muted">
            {result.stats.tasks} tasks ({result.stats.done} done, {result.stats.openHighPriority}{' '}
            open high-priority) · {result.stats.notes} notes
          </p>
          <ul className="list-inside list-disc">
            {result.results.length === 0 && <li className="list-none text-faint">No matches.</li>}
            {result.results.map((r) => (
              <li key={r.entity.id}>
                <span className="text-xs text-muted">{r.entityType}</span> {r.entity.title}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function Media() {
  const quality = useApp((s) => s.policy?.mediaQuality ?? 'high');
  const paused = useApp((s) => s.policy?.pauseSecondaryPanels ?? false);
  const [items, setItems] = useState<MediaIndexItem[]>([]);
  const [images, setImages] = useState<Record<string, LoadedImage>>({});
  const [note, setNote] = useState<string | null>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => {
    loadMediaIndex().then(setItems, () => setItems([]));
    const owned = urls.current;
    return () => owned.forEach((u) => URL.revokeObjectURL(u));
  }, []);

  useEffect(() => {
    if (items.length === 0) return;
    let cancelled = false;
    const q: MediaQuality = quality;
    for (const item of items) {
      if (images[item.id]?.quality === q) continue;
      loadImage(item.id, q).then(
        (img) => {
          urls.current.push(img.url);
          if (!cancelled) setImages((prev) => ({ ...prev, [item.id]: img }));
        },
        (err: unknown) => {
          if (!cancelled)
            setNote(
              err instanceof DeferredError
                ? `Media paused: ${err.message}`
                : 'Some images could not load; showing what is cached.',
            );
        },
      );
    }
    return () => {
      cancelled = true;
    };
    // images is read only to skip variants already loaded; reloading on its change would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, quality]);

  const loaded = Object.values(images);
  const bytes = loaded.reduce((s, i) => s + i.bytes, 0);
  const highBytes = items.filter((m) => images[m.id]).reduce((s, m) => s + m.bytes.high, 0);

  return (
    <Card
      title="Media"
      aside={
        <span className="text-xs text-muted">
          quality: {quality}
          {paused ? ' · panel paused' : ''}
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map((m) => {
          const img = images[m.id];
          return (
            <figure key={m.id} className="overflow-hidden rounded-md border border-line bg-bg">
              {img ? (
                <img src={img.url} alt={m.title} className="aspect-[8/5] w-full object-cover" />
              ) : (
                <div className="flex aspect-[8/5] items-center justify-center text-xs text-faint">
                  not loaded
                </div>
              )}
              <figcaption className="px-2 py-1 text-xs text-muted">
                <span className="block truncate text-ink">{m.title}</span>
                <span className="num block">
                  {img ? `${img.quality} · ${formatBytes(img.bytes)}` : ''}
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>
      {items.length === 0 && (
        <p className="text-sm text-faint">
          Media list not available yet (needs one successful connection).
        </p>
      )}
      {loaded.length > 0 && (
        <p className="mt-2 text-xs text-muted">
          Loaded {formatBytes(bytes)}; the same images in high quality are {formatBytes(highBytes)}
          {highBytes > bytes ? ` (saved ${formatBytes(highBytes - bytes)})` : ''}.
        </p>
      )}
      {note && <p className="mt-1 text-xs text-mode-degraded">{note}</p>}
    </Card>
  );
}

export default function Workspace() {
  const ops = useApp((s) => s.ops);
  const statuses = useMemo(() => opStatusByEntity(ops), [ops]);
  return (
    <div className="space-y-4">
      <SyncStatus />
      <div className="grid gap-4 lg:grid-cols-2">
        <Tasks statuses={statuses} />
        <Notes statuses={statuses} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Search />
        <Media />
      </div>
    </div>
  );
}
