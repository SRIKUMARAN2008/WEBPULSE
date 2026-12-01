import type { NetworkMode, PredictionOk, RiskCategory } from '@webpulse/core';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
} from 'react';
import type { HistoryPoint } from '../stores/app';
import {
  AreaFill,
  CrosshairFill,
  FadeStroke,
  GlowBlur,
  GlowDot,
  GlowDotDefs,
  GlowGrid,
  LABEL_FILL,
  LABEL_STRONG,
  lastValue,
  RevealClip,
} from './glow';
import { fmtTime, MODE_HEX, MODE_STYLE, RISK_HEX } from './ui';

/* ------------------------------------------------------------------ gauge */

/** Upper bound of each risk category, matching `categorise` in @webpulse/core. */
const RISK_ZONES: { to: number; category: RiskCategory }[] = [
  { to: 0.3, category: 'low' },
  { to: 0.6, category: 'elevated' },
  { to: 0.85, category: 'high' },
  { to: 1, category: 'severe' },
];

/**
 * Forecast risk (0..1) as a 240° dial in the Peak chart glow style: a track tinted by risk zone,
 * ticks that light up to the current value, a glowing arc with a pulsing tip, and the category and
 * confidence beside it. The panel is lit in the category colour.
 */
export function RiskGauge({ prediction }: { prediction: PredictionOk }) {
  const id = useId();
  const r = 64;
  const cx = 90;
  const cy = 86;
  const sweep = 240;
  const start = 150; // degrees, measured clockwise from +x
  const pt = (deg: number, rad = r) => {
    const a = (deg * Math.PI) / 180;
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)] as const;
  };
  const arc = (from: number, to: number, rad = r) => {
    const [x1, y1] = pt(from, rad);
    const [x2, y2] = pt(to, rad);
    return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${rad} ${rad} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };
  const at = (f: number) => start + sweep * f;

  const risk = Math.max(0, Math.min(1, prediction.risk));
  const color = RISK_HEX[prediction.category];
  const pct = Math.round(risk * 100);
  const conf = Math.max(0, Math.min(1, prediction.confidence));
  const full = arc(at(0), at(1));
  const [tipX, tipY] = pt(at(risk));
  const ticks = Array.from({ length: 41 }, (_, k) => k / 40);
  const majors = new Set([0, ...RISK_ZONES.map((z) => z.to)]);

  return (
    <div
      className="glow-chart flex flex-wrap items-center justify-center gap-x-5 gap-y-2"
      style={{ '--glow': color, padding: '10px 18px 10px 6px' } as CSSProperties}
    >
      <svg
        viewBox="0 0 180 156"
        className="w-48 shrink-0"
        role="img"
        aria-label={`Forecast risk ${pct} percent, ${prediction.category}`}
      >
        <defs>
          {/* Dial face: lit from the centre in the category colour. */}
          <radialGradient id={`${id}-face`}>
            <stop offset="0" stopColor={color} stopOpacity="0.22" />
            <stop offset="0.6" stopColor={color} stopOpacity="0.06" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </radialGradient>
          {/* The value arc runs through the zone colours, so a rising risk visibly heats up. */}
          <linearGradient
            id={`${id}-arc`}
            gradientUnits="userSpaceOnUse"
            x1={cx - r}
            x2={cx + r}
            y1="0"
            y2="0"
          >
            <stop offset="0" stopColor={RISK_HEX.low} />
            <stop offset="0.42" stopColor={RISK_HEX.elevated} />
            <stop offset="0.72" stopColor={RISK_HEX.high} />
            <stop offset="1" stopColor={RISK_HEX.severe} />
          </linearGradient>
          <GlowDotDefs id={`${id}-dot`} color={color} />
          <filter id={`${id}-blur`} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>

        <circle cx={cx} cy={cy} r={r - 6} fill={`url(#${id}-face)`} />

        {/* Zone-tinted track. */}
        {RISK_ZONES.map((z, k) => {
          const from = k === 0 ? 0 : RISK_ZONES[k - 1]!.to;
          return (
            <path
              key={z.category}
              d={arc(
                at(from) + (k === 0 ? 0 : 1),
                at(z.to) - (k === RISK_ZONES.length - 1 ? 0 : 1),
              )}
              fill="none"
              stroke={RISK_HEX[z.category]}
              strokeOpacity={z.category === prediction.category ? 0.24 : 0.12}
              strokeWidth="9"
              strokeLinecap={k === 0 || k === RISK_ZONES.length - 1 ? 'round' : 'butt'}
            />
          );
        })}

        {/* Ticks light up to the current value. */}
        {ticks.map((f) => {
          const major = majors.has(f);
          const [x1, y1] = pt(at(f), r + 10);
          const [x2, y2] = pt(at(f), r + (major ? 17 : 13));
          const lit = f <= risk + 1e-9;
          return (
            <line
              key={f}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={lit ? color : '#fff'}
              strokeOpacity={lit ? 0.95 : major ? 0.3 : 0.12}
              strokeWidth={major ? 1.6 : 1}
              strokeLinecap="round"
              style={{ transition: 'stroke 0.4s, stroke-opacity 0.4s' }}
            />
          );
        })}

        {/* Value arc: blurred glow under a gradient stroke. */}
        <path
          d={full}
          pathLength={100}
          fill="none"
          stroke={color}
          strokeOpacity="0.55"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${Math.max(pct, 0.01)} 100`}
          filter={`url(#${id}-blur)`}
          style={{ transition: 'stroke-dasharray 0.7s var(--ease-out-expo), stroke 0.4s' }}
        />
        <path
          d={full}
          pathLength={100}
          fill="none"
          stroke={`url(#${id}-arc)`}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${Math.max(pct, 0.01)} 100`}
          style={{ transition: 'stroke-dasharray 0.7s var(--ease-out-expo)' }}
        />

        <g className="glow-dot-in" style={{ animationDelay: '0.2s' }}>
          <GlowDot id={`${id}-dot`} cx={tipX} cy={tipY} color={color} pulse size={0.85} />
        </g>

        {/* Readout. */}
        <text
          x={cx}
          y={cy + 9}
          textAnchor="middle"
          className="display"
          fontSize="40"
          fontWeight="600"
          fill={LABEL_STRONG}
        >
          {pct}
          <tspan fontSize="17" fill={LABEL_FILL} dx="1">
            %
          </tspan>
        </text>
        <text
          x={cx}
          y={cy + 27}
          textAnchor="middle"
          className="num"
          fontSize="8.5"
          letterSpacing="1.8"
          fill={LABEL_FILL}
        >
          RISK
        </text>
        {[0, 1].map((f) => {
          const [lx, ly] = pt(at(f), r + 4);
          return (
            <text
              key={f}
              x={lx}
              y={ly + 16}
              textAnchor="middle"
              className="num"
              fontSize="8.5"
              fill={LABEL_FILL}
            >
              {f * 100}
            </text>
          );
        })}
      </svg>

      <div className="min-w-0 flex-1 pb-1" style={{ minWidth: '8.5rem' }}>
        <div className="num text-[10px] tracking-[0.14em]" style={{ color: LABEL_FILL }}>
          NEXT {prediction.horizonS} S
        </div>
        <div
          className="display mt-1 text-2xl font-semibold capitalize leading-tight"
          style={{ color, textShadow: `0 0 18px ${color}66` }}
        >
          {prediction.category} risk
        </div>
        <div className="mt-3 flex items-baseline justify-between text-xs">
          <span style={{ color: LABEL_FILL }}>Confidence</span>
          <span className="num" style={{ color: LABEL_STRONG }}>
            {Math.round(conf * 100)}%
          </span>
        </div>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full transition-[width] duration-500"
            style={{
              width: `${conf * 100}%`,
              background: color,
              boxShadow: `0 0 10px ${color}`,
            }}
          />
        </div>
        <div className="mt-2.5 text-xs" style={{ color: LABEL_FILL }}>
          <span className="num" style={{ color: LABEL_STRONG }}>
            {prediction.sampleCount}
          </span>{' '}
          samples
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ shared */

/**
 * The chart's drawing width in SVG units: its rendered width, clamped to [min, max]. On a phone
 * the chart is drawn narrower instead of being scaled down, so its labels stay readable.
 */
export function useChartWidth<T extends HTMLElement>(
  max = 640,
  min = 320,
): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(max);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry!.contentRect.width);
      if (w > 0) setWidth(Math.max(min, Math.min(max, w)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [max, min]);
  return [ref, width];
}

/** Nearest index in a sorted time array. */
function nearest(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! < t) lo = mid;
    else hi = mid;
  }
  return Math.abs(times[lo]! - t) <= Math.abs(times[hi]! - t) ? lo : hi;
}

function linePath(
  times: number[],
  values: (number | null)[],
  x: (t: number) => number,
  y: (v: number) => number,
): string {
  let d = '';
  let pen = false;
  values.forEach((v, i) => {
    if (v === null) {
      pen = false;
      return;
    }
    d += `${pen ? 'L' : 'M'}${x(times[i]!).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}

/** Closed area under each continuous run of a line, down to `base`. */
function areaPath(
  times: number[],
  values: (number | null)[],
  x: (t: number) => number,
  y: (v: number) => number,
  base: number,
): string {
  let d = '';
  let run: string[] = [];
  let first = 0;
  let last = 0;
  const flush = () => {
    if (run.length > 1)
      d += `M${first.toFixed(1)},${base}L${run.join('L')}L${last.toFixed(1)},${base}Z`;
    run = [];
  };
  values.forEach((v, i) => {
    if (v === null) return flush();
    const px = x(times[i]!);
    if (run.length === 0) first = px;
    last = px;
    run.push(`${px.toFixed(1)},${y(v).toFixed(1)}`);
  });
  flush();
  return d;
}

function ModeBand({
  times,
  modes,
  x,
  y,
  step,
}: {
  times: number[];
  modes: NetworkMode[];
  x: (t: number) => number;
  y: number;
  step: number;
}) {
  return (
    <g>
      {modes.map((m, i) => (
        <rect
          key={i}
          x={x(times[i]!)}
          y={y}
          width={Math.max(step, 1) + 0.6}
          height={5}
          fill={MODE_HEX[m]}
          opacity={0.9}
        />
      ))}
    </g>
  );
}

interface TooltipRow {
  label: string;
  value: string;
  color: string;
  dashed?: boolean;
}

function Tooltip({
  leftPct,
  time,
  rows,
  mode,
}: {
  leftPct: number;
  time: number;
  rows: TooltipRow[];
  mode?: NetworkMode;
}) {
  const flip = leftPct > 62;
  return (
    <div
      className="pointer-events-none absolute top-1 z-10 min-w-40 rounded-lg border border-line-strong bg-surface-3/95 px-3 py-2 text-xs shadow-xl backdrop-blur"
      style={{
        left: `${leftPct}%`,
        transform: `translateX(${flip ? 'calc(-100% - 10px)' : '10px'})`,
      }}
    >
      <div className="num text-faint">{fmtTime(time)}</div>
      {rows.map((r) => (
        <div key={r.label} className="mt-1 flex items-center gap-2">
          <span
            className="inline-block h-0 w-3 border-t-2"
            style={{ borderColor: r.color, borderStyle: r.dashed ? 'dashed' : 'solid' }}
            aria-hidden
          />
          <span className="text-muted">{r.label}</span>
          <span className="num ml-auto pl-3 text-ink">{r.value}</span>
        </div>
      ))}
      {mode && (
        <div className="mt-1.5 flex items-center gap-2 border-t border-line pt-1.5">
          <span className="h-2 w-2 rounded-sm" style={{ background: MODE_HEX[mode] }} aria-hidden />
          <span className="text-ink">{MODE_STYLE[mode].label}</span>
        </div>
      )}
    </div>
  );
}

function useHover(times: number[], toTime: (viewX: number) => number, width: number) {
  const [idx, setIdx] = useState<number | null>(null);
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (times.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - rect.left) / rect.width) * width;
    setIdx(nearest(times, toTime(vx)));
  };
  return { idx, onPointerMove, onPointerLeave: () => setIdx(null) };
}

/* ------------------------------------------------------------------ network timeline */

interface TimelineProps {
  points: HistoryPoint[];
  /** Window shown, in ms, ending now. */
  windowMs?: number;
}

const ACCENT = 'var(--color-accent)';
const RISK = 'var(--color-risk)';

/**
 * Two aligned panels over the same time axis: latency (area) above, forecast risk (0–100%)
 * below, with the network-mode band between them. Separate scales, never a dual axis. Drawn in
 * the Peak chart's glow style, like the Analytics charts.
 */
export function NetworkTimeline({ points, windowMs = 120_000 }: TimelineProps) {
  const id = useId();
  const [box, width] = useChartWidth<HTMLDivElement>();
  const pad = { l: 46, r: 16 };
  const latTop = 22;
  const latH = 132;
  const bandY = latTop + latH + 12;
  const riskTop = bandY + 32;
  const riskH = 46;
  const riskBase = riskTop + riskH;
  const height = riskBase + 24;

  const now = points.length ? points[points.length - 1]!.t : Date.now();
  const start = now - windowMs;
  const visible = points.filter((p) => p.t >= start);
  const times = visible.map((p) => p.t);
  const lat = visible.map((p) => p.latencyMs);
  const risk = visible.map((p) => p.risk);
  const maxLatency = Math.max(400, ...lat.map((v) => v ?? 0)) * 1.15;
  const plotW = width - pad.l - pad.r;
  const x = (t: number) => pad.l + ((t - start) / windowMs) * plotW;
  const yLat = (v: number) => latTop + (1 - v / maxLatency) * latH;
  const yRisk = (v: number) => riskTop + (1 - v) * riskH;
  const step = plotW / (windowMs / 1000);
  const ticks = [0, 0.5, 1].map((f) => Math.round((maxLatency / 1.15) * f));
  const axis = [1, 0.75, 0.5, 0.25].map((f) => (windowMs / 1000) * f);

  const latTip = lastValue(lat);
  const riskTip = lastValue(risk);
  const tipMode = visible.at(-1)?.mode;

  const hover = useHover(times, (vx) => start + ((vx - pad.l) / plotW) * windowMs, width);
  const h = hover.idx !== null ? visible[hover.idx] : undefined;

  return (
    <div
      className="glow-chart relative"
      style={{ '--glow': tipMode ? MODE_HEX[tipMode] : ACCENT } as CSSProperties}
      ref={box}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label="Latency, network mode and forecast risk over the last two minutes"
        onPointerMove={hover.onPointerMove}
        onPointerLeave={hover.onPointerLeave}
      >
        <defs>
          <AreaFill id={`${id}-lat`} color={ACCENT} />
          <AreaFill id={`${id}-risk`} color={RISK} opacity={0.3} />
          <FadeStroke id={`${id}-latl`} color={ACCENT} x1={pad.l} x2={width - pad.r} />
          <FadeStroke id={`${id}-riskl`} color={RISK} x1={pad.l} x2={width - pad.r} />
          <GlowDotDefs id={`${id}-dl`} color={ACCENT} />
          <GlowDotDefs id={`${id}-dr`} color={RISK} />
          <CrosshairFill id={`${id}-xh`} color={ACCENT} />
          <GlowBlur id={`${id}-blur`} />
          <GlowBlur id={`${id}-bandblur`} std={3} />
          <RevealClip id={`${id}-reveal`} width={width} height={height} />
        </defs>

        <GlowGrid id={id} width={width} height={height} base={riskBase} color={ACCENT} />

        {/* Latency panel. */}
        <text x={pad.l} y={12} fontSize="9.5" letterSpacing="1.4" className="num" fill={LABEL_FILL}>
          LATENCY · ms
        </text>
        {ticks.map((v) => (
          <text
            key={v}
            x={pad.l - 10}
            y={yLat(v) + 3}
            textAnchor="end"
            fontSize="10"
            className="num"
            fill={LABEL_FILL}
          >
            {v}
          </text>
        ))}

        {/* Network mode band, with a soft glow under it. */}
        <g filter={`url(#${id}-bandblur)`} opacity="0.7">
          <ModeBand times={times} modes={visible.map((p) => p.mode)} x={x} y={bandY} step={step} />
        </g>
        <ModeBand times={times} modes={visible.map((p) => p.mode)} x={x} y={bandY} step={step} />

        {/* Risk panel. */}
        {[0, 1].map((v) => (
          <text
            key={v}
            x={pad.l - 10}
            y={yRisk(v) + 3}
            textAnchor="end"
            fontSize="10"
            className="num"
            fill={LABEL_FILL}
          >
            {v * 100}%
          </text>
        ))}
        <text
          x={width - pad.r}
          y={bandY + 20}
          textAnchor="end"
          fontSize="9.5"
          letterSpacing="1.4"
          className="num"
          fill={LABEL_FILL}
        >
          FORECAST RISK
        </text>

        <g clipPath={`url(#${id}-reveal)`}>
          <path d={areaPath(times, lat, x, yLat, latTop + latH)} fill={`url(#${id}-lat)`} />
          <path
            d={linePath(times, lat, x, yLat)}
            fill="none"
            stroke={ACCENT}
            strokeOpacity="0.5"
            strokeWidth="6"
            strokeLinejoin="round"
            strokeLinecap="round"
            filter={`url(#${id}-blur)`}
          />
          <path
            d={linePath(times, lat, x, yLat)}
            fill="none"
            stroke={`url(#${id}-latl)`}
            strokeWidth="2.6"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          <path d={areaPath(times, risk, x, yRisk, riskBase)} fill={`url(#${id}-risk)`} />
          <path
            d={linePath(times, risk, x, yRisk)}
            fill="none"
            stroke={RISK}
            strokeOpacity="0.4"
            strokeWidth="5"
            strokeLinejoin="round"
            strokeLinecap="round"
            filter={`url(#${id}-blur)`}
          />
          <path
            d={linePath(times, risk, x, yRisk)}
            fill="none"
            stroke={`url(#${id}-riskl)`}
            strokeWidth="1.8"
            strokeDasharray="4 4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </g>

        {axis.map((s, k) => (
          <text
            key={s}
            x={x(now - s * 1000)}
            y={height - 6}
            textAnchor={k === 0 ? 'start' : 'middle'}
            fontSize="10"
            className="num"
            fill={LABEL_FILL}
          >
            −{s}s
          </text>
        ))}
        <text
          x={width - pad.r}
          y={height - 6}
          textAnchor="end"
          fontSize="10"
          fontWeight="600"
          className="num"
          fill={LABEL_STRONG}
        >
          now
        </text>

        {h ? (
          <g>
            <line
              x1={x(h.t)}
              x2={x(h.t)}
              y1={latTop}
              y2={riskBase}
              stroke={`url(#${id}-xh)`}
              strokeWidth="1.5"
            />
            {h.latencyMs !== null && (
              <GlowDot id={`${id}-dl`} cx={x(h.t)} cy={yLat(h.latencyMs)} color={ACCENT} />
            )}
            {h.risk !== null && (
              <GlowDot id={`${id}-dr`} cx={x(h.t)} cy={yRisk(h.risk)} color={RISK} size={0.75} />
            )}
          </g>
        ) : (
          <g className="glow-dot-in">
            {latTip >= 0 && (
              <GlowDot
                id={`${id}-dl`}
                cx={x(times[latTip]!)}
                cy={yLat(lat[latTip]!)}
                color={ACCENT}
                pulse
              />
            )}
            {riskTip >= 0 && (
              <GlowDot
                id={`${id}-dr`}
                cx={x(times[riskTip]!)}
                cy={yRisk(risk[riskTip]!)}
                color={RISK}
                size={0.7}
              />
            )}
          </g>
        )}
      </svg>
      {h && (
        <Tooltip
          leftPct={(x(h.t) / width) * 100}
          time={h.t}
          mode={h.mode}
          rows={[
            {
              label: 'Latency',
              value: h.latencyMs === null ? '—' : `${Math.round(h.latencyMs)} ms`,
              color: ACCENT,
            },
            {
              label: 'Risk',
              value: h.risk === null ? 'n/a' : `${Math.round(h.risk * 100)}%`,
              color: RISK,
              dashed: true,
            },
          ]}
        />
      )}
      {visible.length === 0 && (
        <p
          className="absolute inset-0 grid place-items-center text-sm"
          style={{ color: LABEL_FILL }}
        >
          Waiting for the first samples…
        </p>
      )}
    </div>
  );
}

export function TimelineLegend() {
  return (
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted">
      <span className="flex items-center gap-1.5">
        <span className="h-0.5 w-4 rounded bg-accent" aria-hidden />
        Latency (EWMA, ms)
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-0 w-4 border-t-2 border-dashed border-risk" aria-hidden />
        Forecast risk
      </span>
      <span className="flex items-center gap-1.5">
        <span
          className="h-1.5 w-4 rounded-sm bg-gradient-to-r from-mode-healthy via-mode-degraded to-mode-offline"
          aria-hidden
        />
        Network mode
      </span>
    </div>
  );
}

export { Tooltip as ChartTooltip, useHover as useChartHover, linePath, areaPath, ModeBand };
