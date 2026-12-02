import {
  ArrowLeftRight,
  ChartSpline,
  CirclePlay,
  CornerDownLeft,
  FlaskConical,
  Gauge,
  LayoutDashboard,
  ListTodo,
  NotebookPen,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  Square,
  ToggleLeft,
  Unplug,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { updateSettings, useSettings } from '../lib/settings';
import {
  applyPreset,
  getSimInfo,
  resetSim,
  runScenario,
  startSimSession,
  stopSimSession,
} from '../lib/sim';
import { syncTick } from '../lib/sync';
import { createEntity } from '../lib/workspace';
import { useApp } from '../stores/app';
import { toast } from './toast';

interface Command {
  id: string;
  group: 'Go to' | 'Workspace' | 'Simulation' | 'System' | 'Create';
  label: string;
  hint?: string;
  icon: LucideIcon;
  keywords?: string;
  run: () => void | Promise<void>;
}

const GROUP_ORDER: Command['group'][] = ['Workspace', 'Simulation', 'Go to', 'System'];

/** Every query word must appear in the text; matches at word starts and earlier rank higher. 0 = no match. */
function score(text: string, query: string): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1;
  const t = text.toLowerCase();
  let s = 0;
  for (const w of words) {
    const at = t.indexOf(w);
    if (at < 0) return 0;
    const wordStart = at === 0 || /[\s:-]/.test(t[at - 1]!);
    s += (wordStart ? 20 : 8) - Math.min(at, 60) / 10;
  }
  return s;
}

/** The platform's command key, for shortcut hints. */
export const MOD_KEY =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

const errMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Starts this tab's simulation session if needed, so a scenario or preset can run at once. */
async function ensureSession(): Promise<void> {
  if (!useApp.getState().simSessionId) await startSimSession();
}

export function useCommandPalette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return { open, setOpen };
}

/**
 * Mounted only while open, so every opening starts from an empty query. (Kept mounted, the last
 * query survived until an effect cleared it, and fast typing could land before that.)
 */
export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  return open ? <Palette open onClose={onClose} /> : null;
}

/** Simulation scenarios, fetched once per page load for the scenario commands. */
let knownScenarios: { name: string; description: string }[] = [];

function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const simulating = useApp((s) => s.simSessionId !== null);
  const adaptation = useSettings((s) => s.adaptationEnabled);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [scenarios, setScenarios] = useState(knownScenarios);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreFocus.current = document.activeElement as HTMLElement | null;
    setQuery('');
    setActive(0);
    if (scenarios.length === 0)
      getSimInfo().then(
        (info) => {
          if (!info.enabled) return;
          knownScenarios = info.scenarios;
          setScenarios(info.scenarios);
        },
        () => undefined, // the lab is unreachable: scenario commands are simply not offered
      );
    return () => restoreFocus.current?.focus();
  }, [open, scenarios.length]);

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => {
      void navigate(to);
    };
    const list: Command[] = [
      { id: 'go-overview', group: 'Go to', label: 'Overview', icon: LayoutDashboard, run: go('/') },
      {
        id: 'go-analytics',
        group: 'Go to',
        label: 'Analytics',
        icon: ChartSpline,
        run: go('/analytics'),
      },
      {
        id: 'go-workspace',
        group: 'Go to',
        label: 'Workspace',
        icon: ListTodo,
        run: go('/workspace'),
      },
      {
        id: 'go-sync',
        group: 'Go to',
        label: 'Sync Center',
        icon: ArrowLeftRight,
        keywords: 'queue conflicts',
        run: go('/sync'),
      },
      {
        id: 'go-sim',
        group: 'Go to',
        label: 'Simulation Lab',
        icon: FlaskConical,
        keywords: 'sim lab faults',
        run: go('/sim'),
      },
      { id: 'go-bench', group: 'Go to', label: 'Benchmark', icon: Gauge, run: go('/benchmark') },
      {
        id: 'go-settings',
        group: 'Go to',
        label: 'Settings',
        icon: Settings2,
        keywords: 'thresholds',
        run: go('/settings'),
      },
      {
        id: 'sync-now',
        group: 'Workspace',
        label: 'Sync now',
        icon: RefreshCw,
        keywords: 'push pull upload',
        run: async () => {
          await syncTick(true);
          const { unsettled } = useApp.getState().sync;
          toast(unsettled ? 'Sync attempted' : 'Everything is synced', {
            tone: unsettled ? 'info' : 'success',
            body: unsettled ? `${unsettled} change(s) still waiting for the network.` : undefined,
          });
        },
      },
      {
        id: 'new-note',
        group: 'Workspace',
        label: 'New note',
        icon: NotebookPen,
        run: async () => {
          await createEntity('note', { title: 'New note' });
          void navigate('/workspace');
          toast('Note created', { body: 'Saved on this device; it syncs in the background.' });
        },
      },
    ];

    const title = query.trim();
    if (title.length > 1)
      list.unshift({
        id: 'add-task',
        group: 'Create',
        label: `Add task “${title}”`,
        icon: Plus,
        keywords: title,
        run: async () => {
          await createEntity('task', { title });
          toast('Task added', { body: 'Saved on this device; it syncs in the background.' });
        },
      });

    if (scenarios.length) {
      for (const s of scenarios)
        list.push({
          id: `scenario-${s.name}`,
          group: 'Simulation',
          label: `Run scenario: ${s.name}`,
          hint: s.description,
          icon: Workflow,
          keywords: 'simulate fault',
          run: async () => {
            await ensureSession();
            await runScenario(s.name);
            void navigate('/sim');
            toast(`Running ${s.name}`, {
              tone: 'info',
              body: 'Faults are injected into this tab only.',
            });
          },
        });
      list.push({
        id: 'sim-disconnect',
        group: 'Simulation',
        label: 'Drop the connection',
        icon: Unplug,
        keywords: 'offline disconnect outage',
        run: async () => {
          await ensureSession();
          await applyPreset('disconnect');
          toast('Connection dropped for this tab', {
            tone: 'warning',
            body: 'Keep editing: changes queue on this device.',
          });
        },
      });
    }
    if (simulating) {
      list.push(
        {
          id: 'sim-reset',
          group: 'Simulation',
          label: 'Reset network to normal',
          icon: RotateCcw,
          run: async () => {
            await resetSim();
            toast('Network back to normal', { tone: 'info' });
          },
        },
        {
          id: 'sim-stop',
          group: 'Simulation',
          label: 'Stop simulating',
          icon: Square,
          run: async () => {
            await stopSimSession();
            toast('Simulation stopped', { tone: 'info' });
          },
        },
      );
    } else {
      list.push({
        id: 'sim-start',
        group: 'Simulation',
        label: 'Simulate this tab',
        icon: CirclePlay,
        run: async () => {
          await startSimSession();
          toast('Simulating this tab', { tone: 'info', body: 'Other tabs are not affected.' });
        },
      });
    }
    list.push({
      id: 'toggle-adaptation',
      group: 'System',
      label: adaptation ? 'Turn adaptation off (reactive mode)' : 'Turn adaptation back on',
      icon: ToggleLeft,
      keywords: 'compare baseline',
      run: () => {
        updateSettings({ adaptationEnabled: !adaptation });
        toast(adaptation ? 'Adaptation off' : 'Adaptation on', {
          tone: 'info',
          body: adaptation
            ? 'WebPulse now behaves like a reactive app, for comparison.'
            : 'WebPulse adapts to the forecast again.',
        });
      },
    });
    return list;
  }, [navigate, query, scenarios, simulating, adaptation]);

  const results = useMemo(() => {
    const q = query.trim();
    const fallback = commands.find((c) => c.id === 'add-task');
    const scored = commands
      .filter((c) => c !== fallback)
      .map((c) => ({ c, s: score(`${c.label} ${c.keywords ?? ''}`, q) }))
      .filter((r) => r.s > 0);
    // Keep groups together in a fixed order; best match first inside each group. Adding the
    // query as a task is the fallback, so it sits last and never steals Enter from a command.
    const ordered = GROUP_ORDER.flatMap((g) =>
      scored
        .filter((r) => r.c.group === g)
        .sort((a, b) => b.s - a.s)
        .map((r) => r.c),
    );
    return fallback ? [...ordered, fallback] : ordered;
  }, [commands, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const run = (c: Command) => {
    onClose();
    Promise.resolve(c.run()).catch((err: unknown) =>
      toast(`${c.label} failed`, { tone: 'warning', body: errMessage(err) }),
    );
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const c = results[active];
      if (c) run(c);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      e.preventDefault(); // focus stays in the palette while it is open
    }
  };

  let lastGroup: string | null = null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
      <div
        className="palette-backdrop absolute inset-0 bg-black/55 backdrop-blur-[2px]"
        onClick={onClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command menu"
        className="palette relative w-full max-w-xl overflow-hidden rounded-2xl border border-line-strong bg-surface/95 shadow-[0_24px_80px_-20px_rgb(0_0_0/0.8)] backdrop-blur-xl"
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 shrink-0 text-faint" aria-hidden />
          <input
            ref={inputRef}
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={results[active] ? `cmd-${results[active].id}` : undefined}
            aria-autocomplete="list"
            className="palette-input h-13 w-full border-0! bg-transparent! px-0! text-[15px] ring-0!"
            placeholder="Type a command, or a task to add…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="kbd shrink-0">esc</kbd>
        </div>
        <ul
          id="palette-list"
          ref={listRef}
          role="listbox"
          aria-label="Commands"
          className="scroll-thin max-h-[min(24rem,60vh)] overflow-y-auto p-2"
        >
          {results.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-muted">
              No command matches “{query}”.
            </li>
          )}
          {results.map((c, i) => {
            const header = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            const selected = i === active;
            return (
              <li key={c.id} role="presentation">
                {header && (
                  <div className="eyebrow px-2.5 pb-1.5 pt-3 first:pt-1" role="presentation">
                    {header}
                  </div>
                )}
                <div
                  id={`cmd-${c.id}`}
                  role="option"
                  aria-selected={selected}
                  data-index={i}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-sm ${
                    selected ? 'bg-surface-3 text-ink' : 'text-muted'
                  }`}
                  onPointerMove={() => setActive(i)}
                  onClick={() => run(c)}
                >
                  <c.icon
                    className={`h-4 w-4 shrink-0 ${selected ? 'text-accent' : 'text-faint'}`}
                    strokeWidth={1.75}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {c.label}
                    {c.hint && <span className="ml-2 text-xs text-faint">{c.hint}</span>}
                  </span>
                  {selected && (
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-faint sm:flex">
          <span className="flex items-center gap-1.5">
            <kbd className="kbd">↑</kbd>
            <kbd className="kbd">↓</kbd> move
          </span>
          <span className="flex items-center gap-1.5">
            <kbd className="kbd">↵</kbd> run
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <kbd className="kbd">{MOD_KEY} K</kbd> toggle
          </span>
        </div>
      </div>
    </div>
  );
}
