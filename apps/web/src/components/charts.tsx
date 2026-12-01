import type { NetworkMode, PredictionOk } from '@webpulse/core';
import { useEffect, useId, useRef, useState, type PointerEvent, type RefObject } from 'react';
import type { HistoryPoint } from '../stores/app';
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

/**
 * Two aligned panels over the same time axis: latency (area) above, forecast risk (0–100%)
 * below, with the network-mode band between them. Separate scales, never a dual axis.
 */
export function NetworkTimeline({ points, windowMs = 120_000 }: TimelineProps) {
  const id = useId();
  const [box, width] = useChartWidth<HTMLDivElement>();
  const pad = { l: 44, r: 10 };
  const latTop = 8;
  const latH = 130;
  const bandY = latTop + latH + 12;
  const riskTop = bandY + 22;
  const riskH = 44;
  const height = riskTop + riskH + 16;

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

  const hover = useHover(times, (vx) => start + ((vx - pad.l) / plotW) * windowMs, width);
  const h = hover.idx !== null ? visible[hover.idx] : undefined;

  return (
    <div className="relative" ref={box}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full touch-none select-none"
        role="img"
        aria-label="Latency, network mode and forecast risk over the last two minutes"
        onPointerMove={hover.onPointerMove}
        onPointerLeave={hover.onPointerLeave}
      >
        <defs>
          <linearGradient id={`${id}-lat`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}-risk`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--color-risk)" stopOpacity="0.25" />
            <stop offset="1" stopColor="var(--color-risk)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={yLat(v)}
              y2={yLat(v)}
              stroke="var(--color-line)"
              strokeDasharray="2 5"
            />
            <text
              x={pad.l - 8}
              y={yLat(v) + 3}
              textAnchor="end"
              fontSize="10"
              className="num fill-faint"
            >
              {v}
            </text>
          </g>
        ))}
        <text x={pad.l - 8} y={latTop - 0} textAnchor="end" fontSize="9" className="num fill-faint">
          ms
        </text>

        <path d={areaPath(times, lat, x, yLat, latTop + latH)} fill={`url(#${id}-lat)`} />
        <path
          d={linePath(times, lat, x, yLat)}
          fill="none"
          stroke="var(--color-accent)"
          strokeWidth="2"
          strokeLinejoin="round"
        />

        <ModeBand times={times} modes={visible.map((p) => p.mode)} x={x} y={bandY} step={step} />

        {[0, 1].map((v) => (
          <g key={v}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={yRisk(v)}
              y2={yRisk(v)}
              stroke="var(--color-line)"
              strokeDasharray="2 5"
            />
            <text
              x={pad.l - 8}
              y={yRisk(v) + 3}
              textAnchor="end"
              fontSize="10"
              className="num fill-faint"
            >
              {v * 100}%
            </text>
          </g>
        ))}
        <path d={areaPath(times, risk, x, yRisk, riskTop + riskH)} fill={`url(#${id}-risk)`} />
        <path
          d={linePath(times, risk, x, yRisk)}
          fill="none"
          stroke="var(--color-risk)"
          strokeWidth="1.75"
          strokeDasharray="4 3"
        />

        <text x={pad.l} y={height - 2} fontSize="10" className="num fill-faint">
          −{windowMs / 1000}s
        </text>
        <text
          x={width - pad.r}
          y={height - 2}
          textAnchor="end"
          fontSize="10"
          className="num fill-faint"
        >
          now
        </text>

        {h && (
          <g>
            <line
              x1={x(h.t)}
              x2={x(h.t)}
              y1={latTop}
              y2={riskTop + riskH}
              stroke="var(--color-muted)"
              strokeOpacity="0.5"
            />
            {h.latencyMs !== null && (
              <circle
                cx={x(h.t)}
                cy={yLat(h.latencyMs)}
                r="4"
                fill="var(--color-accent)"
                stroke="var(--color-surface)"
                strokeWidth="2"
              />
            )}
            {h.risk !== null && (
              <circle
                cx={x(h.t)}
                cy={yRisk(h.risk)}
                r="4"
                fill="var(--color-risk)"
                stroke="var(--color-surface)"
                strokeWidth="2"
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
              color: 'var(--color-accent)',
            },
            {
              label: 'Risk',
              value: h.risk === null ? 'n/a' : `${Math.round(h.risk * 100)}%`,
              color: 'var(--color-risk)',
              dashed: true,
            },
          ]}
        />
      )}
      {visible.length === 0 && (
        <p className="absolute inset-0 grid place-items-center text-sm text-faint">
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
