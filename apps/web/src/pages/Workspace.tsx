import type { MediaQuality } from '@webpulse/core';
import {
  AlertTriangle,
  Check,
  Clock3,
  CloudOff,
  ImageIcon,
  ListTodo,
  NotebookPen,
  Plus,
  RefreshCw,
  Search as SearchIcon,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { reportError, syncFeedback } from '../components/toast';
import { Card, EmptyState, fmtAgo, PageHeader } from '../components/ui';
import { formatBytes } from '../lib/context';
import type { LocalNote, LocalTask, MediaIndexItem } from '../lib/db';
import { loadImage, loadMediaIndex, type LoadedImage } from '../lib/media';
import { search, type SearchOutcome } from '../lib/search';
import { syncTick } from '../lib/sync';
import { DeferredError } from '../lib/transport';
import { createEntity, deleteEntity, updateEntity } from '../lib/workspace';
import { opStatusByEntity, useApp } from '../stores/app';

type SyncBadge = 'pending' | 'conflict' | 'failed' | undefined;

function Badge({ status }: { status: SyncBadge }) {
  if (!status)
    return (
      <span
        className="inline-flex items-center gap-1 text-xs text-mode-healthy"
        title="Saved on the server"
      >
        <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden />
        synced
      </span>
    );
  const pending = status === 'pending';
  const label = pending ? 'pending' : status === 'conflict' ? 'conflict' : 'rejected';
  const Icon = pending ? Clock3 : AlertTriangle;
  return (
    <span
      className={`chip ${pending ? 'border-mode-degraded/35 bg-mode-degraded/10 text-mode-degraded' : 'border-mode-critical/35 bg-mode-critical/10 text-mode-critical'}`}
    >
      <Icon className="h-3 w-3" aria-hidden />
      {label}
    </span>
  );
}

function useErrorReporter() {
  return reportError;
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
  const cadence = policy?.syncPaused
    ? 'paused while offline'
    : policy
      ? `every ${policy.syncIntervalMs / 1000} s · batch ${policy.syncBatchSize}`
      : '—';
  const items: { label: string; value: string; tone?: string }[] = [
    {
      label: 'Waiting',
      value: String(sync.unsettled),
      tone: sync.unsettled ? 'text-mode-degraded' : '',
    },
    { label: 'Acked (recent)', value: String(sync.counts.acked) },
    { label: 'Last success', value: fmtAgo(sync.lastSuccessAt) },
    { label: 'Cadence', value: cadence },
  ];
  if (sync.counts.conflict > 0)
    items.splice(1, 0, {
      label: 'Conflicts',
      value: String(sync.counts.conflict),
      tone: 'text-mode-critical',
    });
  return (
    <Card
      title="Sync"
      icon={RefreshCw}
      aside={
        <button
          className="btn btn-sm"
          onClick={() =>
            syncTick(true)
              .then(() => syncFeedback(useApp.getState().sync.unsettled))
              .catch(report('Sync'))
          }
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Sync now
        </button>
      }
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        {items.map((it) => (
          <div key={it.label} className="min-w-0">
            <dt className="text-xs text-muted">{it.label}</dt>
            <dd className={`num mt-0.5 truncate text-[15px] ${it.tone ?? ''}`}>{it.value}</dd>
          </div>
        ))}
      </dl>
      {(sync.compression.requests > 0 || !sync.workspaceReady || sync.lastRun?.networkError) && (
        <div className="mt-4 space-y-1 border-t border-line pt-3 text-xs">
          {sync.compression.requests > 0 && (
            <p className="text-muted">
              gzip saved {formatBytes(Math.max(0, saved))} over {sync.compression.requests} push(es)
            </p>
          )}
          {!sync.workspaceReady && (
            <p className="flex items-center gap-1.5 text-mode-degraded">
              <CloudOff className="h-3.5 w-3.5" aria-hidden />
              Workspace not yet created on the server (needs a connection)
            </p>
          )}
          {sync.lastRun?.networkError && (
            <p className="text-mode-critical">
              Last attempt: {sync.lastRun.networkError}. Changes are kept and retried with backoff.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

const PRIORITY_TONE: Record<LocalTask['priority'], string> = {
  low: 'text-faint',
  normal: 'text-muted',
  high: 'text-mode-critical',
};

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
    <li className="group flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-white/[0.02]">
      <input
        type="checkbox"
        checked={task.done}
        aria-label={`Mark "${task.title}" ${task.done ? 'not done' : 'done'}`}
        onChange={(e) =>
          updateEntity('task', task.id, { done: e.target.checked }).catch(report('Update'))
        }
      />
      <input
        className={`min-w-0 flex-1 border-transparent! bg-transparent! px-2! py-1! hover:border-line! ${task.done ? 'text-faint line-through' : ''}`}
        value={title}
        maxLength={200}
        aria-label="Task title"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={saveTitle}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <select
        aria-label="Priority"
        className={`py-1! text-xs! ${PRIORITY_TONE[task.priority]}`}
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
      <span className="w-20 text-right">
        <Badge status={status} />
      </span>
      <button
        className="btn btn-ghost btn-sm text-faint hover:text-mode-critical"
        aria-label={`Delete "${task.title}"`}
        onClick={() => deleteEntity('task', task.id).catch(report('Delete'))}
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden />
      </button>
    </li>
  );
}

function Tasks({ statuses }: { statuses: Map<string, NonNullable<SyncBadge>> }) {
  const tasks = useApp((s) => s.tasks);
  const [title, setTitle] = useState('');
  const report = useErrorReporter();
  const done = tasks.filter((t) => t.done).length;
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
    <Card
      title={`Tasks (${tasks.length})`}
      icon={ListTodo}
      aside={
        tasks.length > 0 ? (
          <span className="num text-xs text-faint">
            {done}/{tasks.length} done
          </span>
        ) : null
      }
    >
      <form onSubmit={add} className="flex gap-2">
        <input
          className="min-w-0 flex-1"
          placeholder="Add a task…"
          value={title}
          maxLength={200}
          aria-label="New task title"
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="btn btn-primary" type="submit" disabled={!title.trim()}>
          <Plus className="h-4 w-4" aria-hidden />
          Add
        </button>
      </form>
      {tasks.length === 0 ? (
        <div className="mt-4">
          <EmptyState icon={ListTodo} title="No tasks yet">
            Tasks save on this device first, so this works offline too.
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-3 -mx-1.5 space-y-0.5">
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
    <li className="rounded-xl border border-line bg-bg/40 p-3 transition-colors focus-within:border-line-strong">
      <div className="flex items-center gap-2">
        <input
          className="min-w-0 flex-1 border-transparent! bg-transparent! px-1! font-medium"
          value={title}
          maxLength={200}
          aria-label="Note title"
          onChange={(e) => setTitle(e.target.value)}
          onBlur={save}
        />
        <Badge status={status} />
        <button
          className="btn btn-ghost btn-sm text-faint hover:text-mode-critical"
          aria-label={`Delete note "${note.title}"`}
          onClick={() => deleteEntity('note', note.id).catch(report('Delete'))}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>
      <textarea
        className="mt-1 block w-full resize-y border-transparent! bg-transparent! px-1! text-muted"
        rows={3}
        value={body}
        maxLength={20_000}
        placeholder="Write something…"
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
      icon={NotebookPen}
      aside={
        <button
          className="btn btn-sm btn-primary"
          onClick={() => createEntity('note', { title: 'New note' }).catch(report('Create note'))}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          New note
        </button>
      }
    >
      {notes.length === 0 ? (
        <EmptyState icon={NotebookPen} title="No notes yet">
          Edits save when you leave a field.
        </EmptyState>
      ) : (
        <ul className="space-y-2.5">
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
    <Card
      title="Search & stats"
      icon={SearchIcon}
      description="Runs on the server when the network is good, on this device when it isn't."
    >
      <form onSubmit={run} className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <SearchIcon
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            aria-hidden
          />
          <input
            className="w-full pl-9!"
            type="search"
            placeholder="Search tasks and notes"
            value={q}
            aria-label="Search text"
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      {result && (
        <div className="mt-4 space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`chip ${result.computed === 'server' ? 'border-mode-stable/35 bg-mode-stable/10 text-mode-stable' : 'border-mode-degraded/35 bg-mode-degraded/10 text-mode-degraded'}`}
            >
              computed: {result.computed}
            </span>
            <span className="num text-xs text-muted">
              {result.tookMs} ms {result.computed === 'server' ? 'round trip' : 'on this device'}
            </span>
            {result.fallbackReason && (
              <span className="text-xs text-muted">
                · server unavailable ({result.fallbackReason})
              </span>
            )}
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            {[
              ['tasks', result.stats.tasks],
              ['done', result.stats.done],
              ['high open', result.stats.openHighPriority],
              ['notes', result.stats.notes],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-line bg-bg/40 py-2">
                <div className="num text-base">{v}</div>
                <div className="text-[11px] text-faint">{k}</div>
              </div>
            ))}
          </div>
          <ul className="space-y-1">
            {result.results.length === 0 && <li className="text-faint">No matches.</li>}
            {result.results.map((r) => (
              <li
                key={r.entity.id}
                className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5"
              >
                <span className="font-mono text-[10.5px] uppercase tracking-wider text-faint">
                  {r.entityType}
                </span>
                <span className="truncate">{r.entity.title}</span>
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
      icon={ImageIcon}
      aside={
        <span className="chip border-line text-muted">
          quality: {quality}
          {paused ? ' · paused' : ''}
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {items.map((m) => {
          const img = images[m.id];
          return (
            <figure key={m.id} className="overflow-hidden rounded-xl border border-line bg-bg">
              {img ? (
                <img src={img.url} alt={m.title} className="aspect-[8/5] w-full object-cover" />
              ) : (
                <div className="flex aspect-[8/5] animate-pulse items-center justify-center bg-surface-2 text-xs text-faint">
                  not loaded
                </div>
              )}
              <figcaption className="px-2 py-1.5 text-xs text-muted">
                <span className="block truncate text-ink">{m.title}</span>
                <span className="num block text-[11px]">
                  {img ? `${img.quality} · ${formatBytes(img.bytes)}` : ' '}
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>
      {items.length === 0 && (
        <EmptyState icon={ImageIcon} title="Media list not available yet">
          It needs one successful connection.
        </EmptyState>
      )}
      {loaded.length > 0 && (
        <p className="mt-3 text-xs text-muted">
          Loaded <span className="num text-ink">{formatBytes(bytes)}</span>; the same images in high
          quality are {formatBytes(highBytes)}
          {highBytes > bytes ? (
            <span className="text-mode-healthy"> (saved {formatBytes(highBytes - bytes)})</span>
          ) : (
            ''
          )}
          .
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
    <>
      <PageHeader
        eyebrow="Work · offline-first"
        title="Workspace"
        description="Tasks and notes save to this device instantly and sync in the background. Pull the network plug: nothing is lost."
      />
      <div className="stagger space-y-4">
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
    </>
  );
}
