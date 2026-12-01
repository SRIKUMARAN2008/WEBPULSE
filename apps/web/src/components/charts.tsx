import type { NetworkMode, PredictionOk } from '@webpulse/core';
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

/** 240° arc gauge for forecast risk (0..1), with quarter ticks. */
export function RiskGauge({ prediction }: { prediction: PredictionOk }) {
  const id = useId();
  const r = 54;
  const cx = 70;
  const cy = 70;
  const sweep = 240;
  const start = 150; // degrees, measured clockwise from +x
  const pt = (deg: number, rad = r) => {
    const a = (deg * Math.PI) / 180;
    return [cx + rad * Math.cos(a), cy + rad * Math.sin(a)] as const;
  };
  const arc = (from: number, to: number) => {
    const [x1, y1] = pt(from);
    const [x2, y2] = pt(to);
    return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };
  const risk = Math.max(0, Math.min(1, prediction.risk));
  const color = RISK_HEX[prediction.category];
  const pct = Math.round(risk * 100);
  return (
    <svg
      viewBox="0 0 140 124"
      className="w-44 shrink-0"
      role="img"
      aria-label={`Forecast risk ${pct} percent, ${prediction.category}`}
    >
      <defs>
        <filter id={`${id}-glow`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
      </defs>
      <path
        d={arc(start, start + sweep)}
        fill="none"
        stroke="var(--color-line)"
        strokeWidth="8"
        strokeLinecap="round"
      />
      {[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const [x1, y1] = pt(start + sweep * f, r - 10);
        const [x2, y2] = pt(start + sweep * f, r - 14);
        return (
          <line
            key={f}
            x1={x1}
            y1={y1}
            x2={x2}
            y2={y2}
            stroke="var(--color-line-strong)"
            strokeWidth="1.5"
          />
        );
      })}
      {risk > 0.005 && (
        <>
          <path
            d={arc(start, start + sweep * risk)}
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeLinecap="round"
            opacity="0.45"
            filter={`url(#${id}-glow)`}
          />
          <path
            d={arc(start, start + sweep * risk)}
            fill="none"
            stroke={color}
            strokeWidth="8"
            strokeLinecap="round"
            style={{ transition: 'stroke 0.4s' }}
          />
        </>
      )}
      <text
        x={cx}
        y={cy + 6}
        textAnchor="middle"
        className="fill-ink display"
        fontSize="34"
        fontWeight="600"
      >
        {pct}
        <tspan fontSize="16" className="fill-muted" dx="1">
          %
        </tspan>
      </text>
      <text
        x={cx}
        y={cy + 24}
        textAnchor="middle"
        className="fill-faint num"
        fontSize="9"
        letterSpacing="1.5"
      >
        RISK
      </text>
    </svg>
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
