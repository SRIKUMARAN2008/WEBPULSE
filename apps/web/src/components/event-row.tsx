import type { AppEvent, EventKind } from '../stores/app';
import { fmtTime } from './ui';

const KIND_STYLE: Record<EventKind, { text: string; dot: string }> = {
  transition: { text: 'text-accent', dot: 'bg-accent' },
  adaptation: { text: 'text-mode-degraded', dot: 'bg-mode-degraded' },
  sync: { text: 'text-mode-healthy', dot: 'bg-mode-healthy' },
  prefetch: { text: 'text-mode-stable', dot: 'bg-mode-stable' },
  info: { text: 'text-muted', dot: 'bg-faint' },
  warning: { text: 'text-mode-critical', dot: 'bg-mode-critical' },
};

/** Classes for an event row's <li>, shared by the static and the animated list. */
export const EVENT_ROW_CLASS = 'relative flex gap-3 py-1.5 pl-5';

/** The inside of one event row: timeline dot, kind, time and message. */
export function EventRowBody({ e }: { e: AppEvent }) {
  return (
    <>
      <span
        className={`absolute left-0.5 top-[13px] h-[7px] w-[7px] rounded-full ring-4 ring-surface ${KIND_STYLE[e.kind].dot}`}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className={`font-mono text-xs capitalize ${KIND_STYLE[e.kind].text}`}>
            {e.kind}
          </span>
          <time className="num ml-auto shrink-0 text-[11px] text-faint">{fmtTime(e.t)}</time>
        </div>
        <p className="break-words text-[13px] leading-snug text-ink/90">{e.message}</p>
      </div>
    </>
  );
}
