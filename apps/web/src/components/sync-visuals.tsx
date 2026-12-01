import { AlertTriangle, CloudOff, Inbox, Laptop, Server, type LucideIcon } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useApp } from '../stores/app';
import { fmtAgo } from './ui';

/*
 * Visual building blocks for the Workspace and Sync Center pages, after the animated-beam,
 * border-beam and illustrated-empty-state patterns popular on 21st.dev. All motion is CSS (see
 * the "sync visuals" block in index.css), so it stays out of the motion bundle and switches off
 * under prefers-reduced-motion with everything else.
 */

type Vars = CSSProperties & Record<`--${string}`, string>;

export type FlowState = 'idle' | 'active' | 'paused' | 'blocked';

const FLOW_COLOR: Record<FlowState, string> = {
  idle: 'var(--color-mode-healthy)',
  active: 'var(--color-accent)',
  paused: 'var(--color-mode-degraded)',
  blocked: 'var(--color-mode-critical)',
};

/** Where the local change queue stands, read from the live store. */
export function useFlowState() {
  const sync = useApp((s) => s.sync);
  const paused = useApp((s) => (s.policy?.syncPaused ?? false) || !s.browserOnline);
  const items = useApp((s) => s.tasks.length + s.notes.length);
  const c = sync.counts;
  const queued = c.pending + c.inflight;
  const problems = c.conflict + c.failed;
  const state: FlowState = paused ? 'paused' : problems ? 'blocked' : queued ? 'active' : 'idle';
  return { state, queued, problems, items, acked: c.acked, sync };
}

/** A light pulse travelling along a hairline, in the colour of the flow state. */
function Beam({ state, on, caption }: { state: FlowState; on: boolean; caption?: string }) {
  const dashed = state === 'paused';
  return (
    <div className="@container relative mt-4 min-w-5 flex-1" aria-hidden>
      {caption && (
        <span className="absolute -top-3.5 left-1/2 hidden -translate-x-1/2 whitespace-nowrap font-mono text-[10px] text-faint @min-[5.5rem]:block">
          {caption}
        </span>
      )}
      <div
        className="beam"
        data-on={on && !dashed ? '' : undefined}
        data-dashed={dashed ? '' : undefined}
        style={{ '--beam': FLOW_COLOR[state] } as Vars}
      />
    </div>
  );
}

function FlowNode({
  icon: Icon,
  label,
  value,
  sub,
  color,
  lit,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  color: string;
  lit: boolean;
}) {
  return (
    <div className="flex w-[5.25rem] shrink-0 flex-col items-center text-center sm:w-32">
      <span
        className="flow-node grid h-11 w-11 place-items-center rounded-xl border border-line bg-surface-2"
        data-lit={lit ? '' : undefined}
        style={{ '--node': color } as Vars}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
      </span>
      <span className="mt-2 text-[11px] text-muted">{label}</span>
      <span className="num mt-0.5 text-sm font-medium leading-tight">{value}</span>
      {sub && <span className="mt-0.5 hidden text-[11px] text-faint sm:block">{sub}</span>}
    </div>
  );
}

/**
 * Device → outbox → server, drawn as an animated beam diagram. Pulses run while changes are
 * queued, the far link turns dashed while sync is paused, and red when something is blocked.
 */
export function SyncPipeline() {
  const { state, queued, problems, items, acked, sync } = useFlowState();
  const policy = useApp((s) => s.policy);
  const color = FLOW_COLOR[state];
  const cadence = policy ? `every ${policy.syncIntervalMs / 1000} s` : 'push';
  const status: Record<FlowState, { text: string; icon?: LucideIcon }> = {
    idle: { text: 'All changes are on the server' },
    active: { text: `Sending ${queued} change${queued === 1 ? '' : 's'}…` },
    paused: { text: 'Sync paused — changes stay safe on this device', icon: CloudOff },
    blocked: {
      text: `${problems} change${problems === 1 ? '' : 's'} need${problems === 1 ? 's' : ''} your decision`,
      icon: AlertTriangle,
    },
  };
  const StatusIcon = status[state].icon;
  return (
    <div className="relative overflow-hidden rounded-xl border border-line bg-bg/50 px-3 pb-4 pt-6 sm:px-6">
      <div className="bg-dots pointer-events-none absolute inset-0 [mask-image:radial-gradient(70%_80%_at_50%_45%,black,transparent)]" />
      <div
        className="pointer-events-none absolute inset-x-0 -bottom-16 h-32 opacity-60 blur-2xl transition-colors duration-700"
        style={{
          background: `radial-gradient(50% 50% at 50% 50%, color-mix(in oklab, ${color} 30%, transparent), transparent)`,
        }}
      />
      <div className="relative flex items-start justify-center">
        <FlowNode
          icon={Laptop}
          label="This device"
          value={`${items} item${items === 1 ? '' : 's'}`}
          sub="IndexedDB"
          color={FLOW_COLOR.idle}
          lit
        />
        <Beam state={state === 'blocked' ? 'active' : state} on={queued > 0} caption="writes" />
        <FlowNode
          icon={Inbox}
          label="Outbox"
          value={queued + problems}
          sub={problems ? `${problems} held` : 'op-id deduped'}
          color={color}
          lit={queued + problems > 0}
        />
        <Beam state={state} on={queued > 0 || state === 'idle'} caption={cadence} />
        <FlowNode
          icon={Server}
          label="Server"
          value={`${acked} acked`}
          sub={fmtAgo(sync.lastSuccessAt)}
          color={state === 'paused' ? FLOW_COLOR.paused : FLOW_COLOR.idle}
          lit={sync.lastSuccessAt !== null && state !== 'paused'}
        />
      </div>
      <p
        className="relative mt-4 flex items-center justify-center gap-1.5 text-center text-xs"
        style={{ color: state === 'idle' ? 'var(--color-muted)' : color }}
        role="status"
      >
        {StatusIcon && <StatusIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />}
        {status[state].text}
      </p>
    </div>
  );
}

/** A light that runs around a card's border; drop it inside any `relative` rounded box. */
export function BorderBeam({ color = 'var(--color-accent)' }: { color?: string }) {
  return <span className="border-beam" style={{ '--beam': color } as Vars} aria-hidden />;
}

/** A small circular progress meter with a label in the middle. */
export function ProgressRing({
  value,
  size = 34,
  stroke = 3,
  color = 'var(--color-mode-healthy)',
  children,
  label,
}: {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  children?: ReactNode;
  label: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <span
      className="relative inline-grid shrink-0 place-items-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--color-line-strong)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - v)}
          style={{
            transition: 'stroke-dashoffset 0.6s var(--ease-out-expo)',
            filter: `drop-shadow(0 0 4px color-mix(in oklab, ${color} 60%, transparent))`,
          }}
        />
      </svg>
      {children && (
        <span className="num absolute inset-0 grid place-items-center text-[10px]">{children}</span>
      )}
    </span>
  );
}

/**
 * Empty state with three fanned icon tiles that spread on hover, plus an optional row of
 * one-click starters underneath.
 */
export function IllustratedEmpty({
  icons,
  title,
  children,
  actions,
  tone = 'var(--color-accent)',
}: {
  icons: [LucideIcon, LucideIcon, LucideIcon];
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  tone?: string;
}) {
  const [Left, Mid, Right] = icons;
  const tile =
    'relative grid h-12 w-12 place-items-center rounded-xl border border-line bg-surface-2 shadow-lg shadow-black/40 ring-1 ring-white/[0.04] transition duration-500 ease-out';
  return (
    <div className="group relative overflow-hidden rounded-xl border border-dashed border-line px-4 py-8 text-center transition-colors duration-300 hover:border-line-strong hover:bg-surface-2/30">
      <div
        className="pointer-events-none absolute left-1/2 top-4 h-24 w-48 -translate-x-1/2 rounded-full opacity-40 blur-2xl transition-opacity duration-500 group-hover:opacity-70"
        style={{ background: `color-mix(in oklab, ${tone} 22%, transparent)` }}
      />
      <div className="relative isolate flex justify-center" aria-hidden>
        <span
          className={`${tile} left-2.5 top-1.5 -rotate-6 group-hover:-translate-x-4 group-hover:-translate-y-0.5 group-hover:-rotate-12`}
        >
          <Left className="h-5 w-5 text-faint" strokeWidth={1.5} />
        </span>
        <span className={`${tile} z-10 bg-surface-3 group-hover:-translate-y-1`}>
          <Mid className="h-5 w-5" style={{ color: tone }} strokeWidth={1.5} />
        </span>
        <span
          className={`${tile} right-2.5 top-1.5 rotate-6 group-hover:-translate-y-0.5 group-hover:translate-x-4 group-hover:rotate-12`}
        >
          <Right className="h-5 w-5 text-faint" strokeWidth={1.5} />
        </span>
      </div>
      <p className="relative mt-5 text-sm font-medium">{title}</p>
      {children && <p className="relative mx-auto mt-1 max-w-xs text-xs text-muted">{children}</p>}
      {actions && (
        <div className="relative mt-4 flex flex-wrap justify-center gap-1.5">{actions}</div>
      )}
    </div>
  );
}

/** A rounded pill button for quick starters and suggestions. */
export function PillButton({
  children,
  onClick,
  label,
  icon: Icon,
}: {
  children: ReactNode;
  onClick: () => void;
  label?: string;
  icon?: LucideIcon;
}) {
  return (
    <button type="button" className="pill-btn" onClick={onClick} aria-label={label}>
      {Icon && <Icon className="h-3 w-3 text-faint" aria-hidden />}
      {children}
    </button>
  );
}

/** Faded skeleton rows behind a centred message, so an empty table still reads as a table. */
export function GhostRows({
  icon: Icon,
  title,
  children,
  rows = 4,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  rows?: number;
}) {
  const widths = ['46%', '62%', '38%', '54%', '44%'];
  return (
    <div className="relative min-h-[13rem] overflow-hidden rounded-xl border border-dashed border-line">
      <div
        className="space-y-2 p-3 [mask-image:linear-gradient(to_bottom,black_30%,transparent_100%)]"
        aria-hidden
      >
        {Array.from({ length: rows }, (_, k) => (
          <div
            key={k}
            className="ghost-row flex items-center gap-3 rounded-lg border border-line bg-surface-2/70 px-3 py-2.5"
            style={{ animationDelay: `${k * 160}ms` }}
          >
            <span className="h-2 w-10 rounded-full bg-line-strong" />
            <span
              className="h-2 rounded-full bg-line-strong/80"
              style={{ width: widths[k % widths.length] }}
            />
            <span className="ml-auto h-4 w-14 rounded-full border border-line bg-bg/60" />
          </div>
        ))}
      </div>
      <div className="absolute inset-0 flex flex-col items-center justify-center bg-[radial-gradient(45%_50%_at_50%_55%,var(--color-surface)_40%,transparent)] px-4 text-center">
        <span className="grid h-10 w-10 place-items-center rounded-xl border border-line bg-surface-2 shadow-lg shadow-black/40">
          <Icon className="h-5 w-5 text-faint" strokeWidth={1.5} aria-hidden />
        </span>
        <p className="mt-3 text-sm font-medium">{title}</p>
        {children && <p className="mt-1 max-w-xs text-xs text-muted">{children}</p>}
      </div>
    </div>
  );
}

/** A compact stat tile with a tinted corner glow when it carries a signal. */
export function StatTile({
  icon: Icon,
  label,
  value,
  hint,
  color,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** CSS colour; tiles without one stay neutral. */
  color?: string;
}) {
  return (
    <div
      className="stat-tile relative min-w-0 overflow-hidden rounded-xl border border-line bg-bg/40 px-3.5 py-3"
      style={color ? ({ '--tone': color } as Vars) : undefined}
      data-tone={color ? '' : undefined}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-xs text-muted">{label}</span>
        <Icon
          className="h-3.5 w-3.5 shrink-0"
          style={{ color: color ?? 'var(--color-faint)' }}
          strokeWidth={1.75}
          aria-hidden
        />
      </div>
      <div
        className="num mt-1.5 truncate text-xl font-medium leading-tight tracking-tight"
        style={color ? { color } : undefined}
      >
        {value}
      </div>
      {hint && <div className="mt-0.5 truncate text-[11px] text-faint">{hint}</div>}
    </div>
  );
}
