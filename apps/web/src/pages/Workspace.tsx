import type { MediaQuality } from '@webpulse/core';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Clock3,
  CloudOff,
  FileText,
  Flag,
  Gauge,
  History,
  ImageIcon,
  Laptop,
  Lightbulb,
  ListTodo,
  MapPin,
  NotebookPen,
  Plus,
  RefreshCw,
  Search as SearchIcon,
  Server,
  Trash2,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { reportError, syncFeedback } from '../components/toast';
import {
  BorderBeam,
  IllustratedEmpty,
  PillButton,
  ProgressRing,
  StatTile,
  SyncPipeline,
  useFlowState,
} from '../components/sync-visuals';
import { AnimatedNumber, Card, EmptyState, fmtAgo, PageHeader } from '../components/ui';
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
  const { state } = useFlowState();
  const [, setNow] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const report = useErrorReporter();
  const saved = sync.compression.raw - sync.compression.sent;
  const conflicts = sync.counts.conflict + sync.counts.failed;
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
      {state === 'active' && <BorderBeam />}
      {state === 'blocked' && <BorderBeam color="var(--color-mode-critical)" />}
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <SyncPipeline />
        <div className="grid grid-cols-2 gap-2.5">
          <StatTile
            icon={Clock3}
            label="Waiting"
            value={<AnimatedNumber value={sync.unsettled} />}
            hint={sync.unsettled ? 'kept on this device' : 'nothing queued'}
            color={sync.unsettled ? 'var(--color-mode-degraded)' : undefined}
          />
          {conflicts > 0 ? (
            <StatTile
              icon={AlertTriangle}
              label="Conflicts"
              value={conflicts}
              hint="open Sync Center"
              color="var(--color-mode-critical)"
            />
          ) : (
            <StatTile
              icon={CheckCheck}
              label="Acked (recent)"
              value={<AnimatedNumber value={sync.counts.acked} />}
              hint="confirmed by server"
              color={sync.counts.acked ? 'var(--color-mode-healthy)' : undefined}
            />
          )}
          <StatTile
            icon={History}
            label="Last success"
            value={fmtAgo(sync.lastSuccessAt)}
            hint={sync.lastRun ? `last push ${fmtAgo(sync.lastRun.t)}` : 'no push yet'}
          />
          <StatTile
            icon={policy?.syncPaused ? CloudOff : Gauge}
            label="Cadence"
            value={
              policy?.syncPaused ? 'paused' : policy ? `${policy.syncIntervalMs / 1000} s` : '—'
            }
            hint={
              policy?.syncPaused
                ? 'while offline'
                : policy
                  ? `batch ${policy.syncBatchSize}${sync.compression.requests > 0 ? ` · gzip −${formatBytes(Math.max(0, saved))}` : ''}`
                  : 'waiting for first reading'
            }
            color={policy?.syncPaused ? 'var(--color-mode-degraded)' : undefined}
          />
        </div>
      </div>
      {(!sync.workspaceReady || sync.lastRun?.networkError) && (
        <div className="mt-4 space-y-1 border-t border-line pt-3 text-xs">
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

const PRIORITY_BAR: Record<LocalTask['priority'], string> = {
  low: 'bg-line-strong',
  normal: 'bg-accent/60',
  high: 'bg-mode-critical',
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
    <li className="group relative flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-transparent py-1.5 pl-3.5 pr-1.5 transition-colors hover:border-line hover:bg-white/[0.02]">
      <span
        className={`absolute bottom-2 left-1 top-2 w-[3px] rounded-full ${task.done ? 'bg-line' : PRIORITY_BAR[task.priority]}`}
        aria-hidden
      />
      <input
        type="checkbox"
        checked={task.done}
        aria-label={`Mark "${task.title}" ${task.done ? 'not done' : 'done'}`}
        onChange={(e) =>
          updateEntity('task', task.id, { done: e.target.checked }).catch(report('Update'))
        }
      />
      <input
        className={`min-w-[9rem] flex-1 border-transparent! bg-transparent! px-2! py-1! hover:border-line! ${task.done ? 'text-faint line-through' : ''}`}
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

type TaskFilter = 'all' | 'open' | 'done';

/** One-click starter tasks that exercise the offline queue. */
const TASK_STARTERS: { title: string; priority: LocalTask['priority'] }[] = [
  { title: 'Edit while offline', priority: 'high' },
  { title: 'Write a field report', priority: 'normal' },
  { title: 'Check media savings', priority: 'low' },
];

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; count: number }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg border border-line bg-bg/60 p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors ${
            value === o.value
              ? 'bg-surface-3 text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]'
              : 'text-muted hover:text-ink'
          }`}
        >
          {o.label}
          <span className="num text-[10px] text-faint">{o.count}</span>
        </button>
      ))}
    </div>
  );
}

function Tasks({ statuses }: { statuses: Map<string, NonNullable<SyncBadge>> }) {
  const tasks = useApp((s) => s.tasks);
  const [title, setTitle] = useState('');
  const [filter, setFilter] = useState<TaskFilter>('all');
  const report = useErrorReporter();
  const done = tasks.filter((t) => t.done).length;
  const shown = tasks.filter((t) =>
    filter === 'all' ? true : filter === 'done' ? t.done : !t.done,
  );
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
          <span className="flex items-center gap-2">
            <span className="num text-xs text-faint">
              {done}/{tasks.length} done
            </span>
            <ProgressRing
              value={done / tasks.length}
              size={28}
              label={`${Math.round((done / tasks.length) * 100)}% of tasks done`}
            />
          </span>
        ) : null
      }
    >
      <form onSubmit={add} className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Plus
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
            aria-hidden
          />
          <input
            className="w-full pl-9!"
            placeholder="Add a task…"
            value={title}
            maxLength={200}
            aria-label="New task title"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <button className="btn btn-primary" type="submit" disabled={!title.trim()}>
          Add
          <kbd className="hidden rounded border border-accent-ink/20 px-1 font-mono text-[10px] text-accent-ink/70 sm:inline">
            ↵
          </kbd>
        </button>
      </form>
      {tasks.length === 0 ? (
        <div className="mt-4">
          <IllustratedEmpty
            icons={[Flag, ListTodo, CheckCheck]}
            title="No tasks yet"
            actions={TASK_STARTERS.map((s) => (
              <PillButton
                key={s.title}
                icon={Plus}
                label={`Add task: ${s.title}`}
                onClick={() =>
                  createEntity('task', { title: s.title, priority: s.priority }).catch(
                    report('Create task'),
                  )
                }
              >
                {s.title}
              </PillButton>
            ))}
          >
            Tasks save on this device first, so this works offline too. Start with one of these:
          </IllustratedEmpty>
        </div>
      ) : (
        <>
          <div className="mt-3 flex items-center justify-between gap-2">
            <Segmented
              label="Filter tasks"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All', count: tasks.length },
                { value: 'open', label: 'Open', count: tasks.length - done },
                { value: 'done', label: 'Done', count: done },
              ]}
            />
            <span className="hidden items-center gap-3 text-[11px] text-faint sm:flex">
              {(['high', 'normal', 'low'] as const).map((p) => (
                <span key={p} className="inline-flex items-center gap-1">
                  <span className={`h-2 w-[3px] rounded-full ${PRIORITY_BAR[p]}`} aria-hidden />
                  {p}
                </span>
              ))}
            </span>
          </div>
          {shown.length === 0 ? (
            <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-faint">
              {filter === 'done' ? 'Nothing ticked off yet.' : 'Everything is done. Nice.'}
            </p>
          ) : (
            <ul className="mt-2 space-y-0.5">
              {shown.map((t) => (
                <TaskRow key={t.id} task={t} status={statuses.get(t.id)} />
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

const NOTE_TEMPLATES: { label: string; icon: LucideIcon; title: string; body: string }[] = [
  {
    label: 'Meeting notes',
    icon: Users,
    title: 'Meeting notes',
    body: 'Attendees:\n\nDecisions:\n- \n\nNext steps:\n- ',
  },
  {
    label: 'Field report',
    icon: MapPin,
    title: 'Field report',
    body: 'Location:\nSignal: \n\nWhat happened:\n',
  },
  { label: 'Quick idea', icon: Lightbulb, title: 'Idea', body: '' },
];

const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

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
  const dirty = body !== note.body || (title.trim() !== note.title && title.trim() !== '');
  return (
    <li className="group relative overflow-hidden rounded-xl border border-line bg-bg/40 p-3 transition-colors focus-within:border-accent/40 hover:border-line-strong">
      <span
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-accent/50 to-transparent opacity-0 transition-opacity group-focus-within:opacity-100"
        aria-hidden
      />
      <div className="flex items-center gap-2">
        <NotebookPen className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={1.75} aria-hidden />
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
        rows={Math.min(8, Math.max(3, body.split('\n').length))}
        value={body}
        maxLength={20_000}
        placeholder="Write something…"
        aria-label="Note body"
        onChange={(e) => setBody(e.target.value)}
        onBlur={save}
      />
      <div className="mt-1 flex items-center justify-between px-1 text-[11px] text-faint">
        <span className="num">
          {wordCount(body)} word{wordCount(body) === 1 ? '' : 's'}
        </span>
        <span>{dirty ? 'saves when you leave the field' : 'saved on this device'}</span>
      </div>
    </li>
  );
}

function Notes({ statuses }: { statuses: Map<string, NonNullable<SyncBadge>> }) {
  const notes = useApp((s) => s.notes);
  const report = useErrorReporter();
  const create = (title = 'New note', body = '') =>
    createEntity('note', { title, body }).catch(report('Create note'));
  return (
    <Card
      title={`Notes (${notes.length})`}
      icon={NotebookPen}
      aside={
        <button className="btn btn-sm btn-primary" onClick={() => void create()}>
          <Plus className="h-3.5 w-3.5" aria-hidden />
          New note
        </button>
      }
    >
      {notes.length === 0 ? (
        <IllustratedEmpty
          icons={[FileText, NotebookPen, Lightbulb]}
          title="No notes yet"
          tone="var(--color-mode-stable)"
          actions={NOTE_TEMPLATES.map((t) => (
            <PillButton
              key={t.label}
              icon={t.icon}
              label={`New note from template: ${t.label}`}
              onClick={() => void create(t.title, t.body)}
            >
              {t.label}
            </PillButton>
          ))}
        >
          Edits save when you leave a field. Start from a template:
        </IllustratedEmpty>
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

/** Which side runs search right now, per the adaptation policy. */
function ComputeSides() {
  const where = useApp((s) => s.policy?.computeLocation ?? 'server');
  const sides = [
    { key: 'server', icon: Server, label: 'Server', hint: 'when the network is good' },
    { key: 'local', icon: Laptop, label: 'This device', hint: "when it isn't" },
  ] as const;
  return (
    <div className="grid grid-cols-2 gap-2">
      {sides.map((s) => {
        const on = where === s.key;
        return (
          <div
            key={s.key}
            className={`relative flex items-center gap-2.5 overflow-hidden rounded-xl border px-3 py-2.5 transition-colors ${
              on ? 'border-accent/40 bg-accent/[0.07]' : 'border-line bg-bg/40'
            }`}
          >
            {on && <BorderBeam />}
            <span
              className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${on ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line bg-surface-2 text-faint'}`}
            >
              <s.icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-sm">
                {s.label}
                {on && (
                  <span className="chip border-accent/40 bg-accent/10 px-1.5! py-0! text-[10px] text-accent">
                    active
                  </span>
                )}
              </span>
              <span className="block truncate text-[11px] text-faint">{s.hint}</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Search() {
  const [q, setQ] = useState('');
  const [result, setResult] = useState<SearchOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const report = useErrorReporter();
  const tasks = useApp((s) => s.tasks);
  const notes = useApp((s) => s.notes);
  const suggestions = useMemo(() => {
    const words = new Set<string>();
    for (const e of [...tasks, ...notes])
      for (const w of e.title.toLowerCase().split(/[^a-z0-9]+/))
        if (w.length > 3 && words.size < 4) words.add(w);
    return [...words];
  }, [tasks, notes]);
  const runQuery = (query: string) => {
    setBusy(true);
    search(query)
      .then(setResult, report('Search'))
      .finally(() => setBusy(false));
  };
  const run = (e: FormEvent) => {
    e.preventDefault();
    runQuery(q);
  };
  return (
    <Card
      title="Search & stats"
      icon={SearchIcon}
      description="Runs on the server when the network is good, on this device when it isn't."
    >
      <ComputeSides />
      <form onSubmit={run} className="mt-3 flex gap-2">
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
      {!result && suggestions.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-faint">Try</span>
          {suggestions.map((w) => (
            <PillButton
              key={w}
              icon={SearchIcon}
              label={`Search for ${w}`}
              onClick={() => {
                setQ(w);
                runQuery(w);
              }}
            >
              {w}
            </PillButton>
          ))}
        </div>
      )}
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
