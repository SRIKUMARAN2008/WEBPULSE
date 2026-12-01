import { AlertTriangle, Check, Info, X, type LucideIcon } from 'lucide-react';
import { create } from 'zustand';
import { playSfx } from '../lib/sound';
import { logEvent } from '../stores/app';

export type ToastTone = 'success' | 'info' | 'warning';

interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  body?: string;
  /** Set when the toast starts leaving, so it can animate out before removal. */
  leaving?: boolean;
}

const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));
let nextId = 0;
const MAX = 4;
const LIFETIME_MS = 4200;

function dismiss(id: number): void {
  useToasts.setState((s) => ({
    toasts: s.toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)),
  }));
  setTimeout(() => {
    useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  }, 180);
}

/** Short feedback for something the user just did. Not for background events (those go to the event log). */
export function toast(title: string, opts: { tone?: ToastTone; body?: string } = {}): void {
  const id = ++nextId;
  playSfx(opts.tone ?? 'success');
  useToasts.setState((s) => ({
    toasts: [...s.toasts, { id, tone: opts.tone ?? 'success', title, body: opts.body }].slice(-MAX),
  }));
  setTimeout(() => dismiss(id), LIFETIME_MS);
}

const TONE: Record<ToastTone, { icon: LucideIcon; text: string; ring: string }> = {
  success: { icon: Check, text: 'text-mode-healthy', ring: 'bg-mode-healthy/12' },
  info: { icon: Info, text: 'text-accent', ring: 'bg-accent/12' },
  warning: { icon: AlertTriangle, text: 'text-mode-critical', ring: 'bg-mode-critical/12' },
};

function ToastItem({ t }: { t: Toast }) {
  const s = TONE[t.tone];
  return (
    <li
      className={`toast pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-line-strong bg-surface-2/95 p-3 pr-2 shadow-[0_12px_40px_-12px_rgb(0_0_0/0.7)] backdrop-blur-xl ${t.leaving ? 'toast-leave' : ''}`}
    >
      <span
        className={`mt-px grid h-6 w-6 shrink-0 place-items-center rounded-full ${s.ring} ${
          t.tone === 'success' ? `fx-burst ${s.text}` : ''
        }`}
      >
        <s.icon className={`h-3.5 w-3.5 ${s.text}`} strokeWidth={2.25} aria-hidden />
      </span>
      <div className="min-w-0 flex-1 py-0.5">
        <p className="text-sm font-medium leading-snug">{t.title}</p>
        {t.body && <p className="mt-0.5 text-xs leading-snug text-muted">{t.body}</p>}
      </div>
      <button
        className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition-colors hover:bg-surface-3 hover:text-ink"
        onClick={() => dismiss(t.id)}
        aria-label="Dismiss notification"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </li>
  );
}

export function Toaster() {
  const toasts = useToasts((s) => s.toasts);
  return (
    <ol
      className="toaster pointer-events-none fixed bottom-4 right-4 left-4 z-50 flex flex-col items-end gap-2 sm:left-auto sm:w-[22rem]"
      aria-live="polite"
      aria-label="Notifications"
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </ol>
  );
}

/** Error handler for a user action: logs it to the event list and tells the user right away. */
export function reportError(action: string) {
  return (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    logEvent('warning', `${action} failed: ${message}`);
    toast(`${action} failed`, { tone: 'warning', body: message });
  };
}

/** Tells the user how a manual sync went. */
export function syncFeedback(unsettled: number): void {
  if (unsettled === 0) toast('Everything is synced');
  else
    toast('Sync attempted', {
      tone: 'info',
      body: `${unsettled} change(s) still waiting; they retry automatically.`,
    });
}
