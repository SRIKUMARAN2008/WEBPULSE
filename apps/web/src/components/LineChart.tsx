import type { NetworkMode } from '@webpulse/core';
import { useId, type CSSProperties } from 'react';
import { areaPath, ChartTooltip, linePath, ModeBand, useChartHover, useChartWidth } from './charts';

export interface Series {
  label: string;
  color: string;
  dashed?: boolean;
  values: (number | null)[];
}

interface Props {
  title: string;
  times: number[];
  series: Series[];
  /** Fixed upper bound; otherwise the max of the data (with headroom). */
  yMax?: number;
  formatY: (v: number) => string;
  modes?: NetworkMode[];
  height?: number;
  /**
   * `glow` draws the chart the way the Peak chart card does: a dark panel lit from the bottom edge
   * in the first series' colour, a fading grid, glowing lines that draw in, and a live dot.
   */
  variant?: 'plain' | 'glow';
  /** Glow variant only: colour of the panel light and grid. Defaults to the first series' colour. */
  glowColor?: string;
}

/**
 * Lightweight multi-series SVG line chart: first series gets a soft area fill, an optional
 * mode band sits under the plot, and a crosshair tooltip reads out every series.
 */
export function LineChart({
  title,
  times,
  series,
  yMax,
  formatY,
  modes,
  height = 190,
  variant = 'plain',
  glowColor,
}: Props) {
  const id = useId();
  const glow = variant === 'glow';
  const accent = glowColor ?? series[0]?.color ?? 'var(--color-accent)';
  const [box, width] = useChartWidth<HTMLDivElement>();
  const pad = { l: 46, r: glow ? 16 : 10, t: glow ? 16 : 10, b: modes ? 24 : 12 };
  const start = times[0] ?? 0;
  const end = times[times.length - 1] ?? 1;
  const span = Math.max(1, end - start);
  const dataMax = Math.max(
    0,
    ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)),
  );
  const top = yMax ?? Math.max(1, dataMax * 1.15);
  const plotW = width - pad.l - pad.r;
  const base = height - pad.b;
  const x = (t: number) => pad.l + ((t - start) / span) * plotW;
  const y = (v: number) => pad.t + (1 - Math.min(v, top) / top) * (base - pad.t);
  const step = times.length > 1 ? plotW / (times.length - 1) : 0;
  const ticks = [0, 0.5, 1].map((f) => top * f);

  const hover = useChartHover(times, (vx) => start + ((vx - pad.l) / plotW) * span, width);
  const i = hover.idx;

  const svgProps = {
    viewBox: `0 0 ${width} ${height}`,
    className: 'h-auto w-full touch-none select-none',
    role: 'img',
    'aria-label': title,
    onPointerMove: hover.onPointerMove,
    onPointerLeave: hover.onPointerLeave,
  } as const;

  return (
    <figure>
      <div
        className={glow ? 'glow-chart relative' : 'relative'}
        style={glow ? ({ '--glow': accent } as CSSProperties) : undefined}
        ref={box}
      >
        {glow ? (
          <svg {...svgProps}>
            <GlowPlot
              id={id}
              accent={accent}
              width={width}
              height={height}
              pad={pad}
              base={base}
              times={times}
              series={series}
              modes={modes}
              ticks={ticks}
              step={step}
              hoverIdx={i}
              x={x}
              y={y}
              formatY={formatY}
            />
          </svg>
        ) : (
          <svg {...svgProps}>
            <defs>
              <linearGradient id={`${id}-fill`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor={series[0]?.color} stopOpacity="0.22" />
                <stop offset="1" stopColor={series[0]?.color} stopOpacity="0" />
              </linearGradient>
            </defs>
            {ticks.map((v) => (
              <g key={v}>
                <line
                  x1={pad.l}
                  x2={width - pad.r}
                  y1={y(v)}
                  y2={y(v)}
                  stroke="var(--color-line)"
                  strokeDasharray="2 5"
                />
                <text
                  x={pad.l - 8}
                  y={y(v) + 3}
                  textAnchor="end"
                  fontSize="10"
                  className="num fill-faint"
                >
                  {formatY(v)}
                </text>
              </g>
            ))}
            {modes && <ModeBand times={times} modes={modes} x={x} y={base + 10} step={step} />}
            {series[0] && (
              <path d={areaPath(times, series[0].values, x, y, base)} fill={`url(#${id}-fill)`} />
            )}
            {series.map((s) => (
              <path
                key={s.label}
                d={linePath(times, s.values, x, y)}
                fill="none"
                stroke={s.color}
                strokeWidth={s.dashed ? 1.75 : 2}
                strokeLinejoin="round"
                strokeDasharray={s.dashed ? '4 3' : undefined}
              />
            ))}
            {i !== null && times[i] !== undefined && (
              <g>
                <line
                  x1={x(times[i])}
                  x2={x(times[i])}
                  y1={pad.t}
                  y2={base}
                  stroke="var(--color-muted)"
                  strokeOpacity="0.5"
                />
                {series.map((s) => {
                  const v = s.values[i];
                  return v === null || v === undefined ? null : (
                    <circle
                      key={s.label}
                      cx={x(times[i]!)}
                      cy={y(v)}
                      r="4"
                      fill={s.color}
                      stroke="var(--color-surface)"
                      strokeWidth="2"
                    />
                  );
                })}
              </g>
            )}
          </svg>
        )}
        {i !== null && times[i] !== undefined && (
          <ChartTooltip
            leftPct={(x(times[i]) / width) * 100}
            time={times[i]}
            mode={modes?.[i]}
            rows={series.map((s) => {
              const v = s.values[i];
              return {
                label: s.label,
                color: s.color,
                dashed: s.dashed,
                value: v === null || v === undefined ? '—' : formatY(v),
              };
            })}
          />
        )}
        {times.length === 0 && (
          <p className="absolute inset-0 grid place-items-center text-sm text-faint">
            No data yet.
          </p>
        )}
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted">
        {series.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span
              className="inline-block h-0 w-4 border-t-2"
              style={{ borderColor: s.color, borderStyle: s.dashed ? 'dashed' : 'solid' }}
              aria-hidden
            />
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ glow variant */

const GRID_DX = 40;
const GRID_DY = 32;
const LABEL_FILL = 'rgb(206 214 236 / 0.6)';

interface GlowPlotProps {
  id: string;
  accent: string;
  width: number;
  height: number;
  pad: { l: number; r: number; t: number; b: number };
  base: number;
  times: number[];
  series: Series[];
  modes?: NetworkMode[];
  ticks: number[];
  step: number;
  hoverIdx: number | null;
  x: (t: number) => number;
  y: (v: number) => number;
  formatY: (v: number) => string;
}

/** Last index holding a value, or -1. */
function lastValue(values: (number | null)[]) {
  for (let k = values.length - 1; k >= 0; k--) if (values[k] !== null) return k;
  return -1;
}

/** A glowing dot like the Peak chart's: soft halo, coloured body lit from below. */
function GlowDot({
  id,
  cx,
  cy,
  color,
  pulse,
}: {
  id: string;
  cx: number;
  cy: number;
  color: string;
  pulse?: boolean;
}) {
  return (
    <g transform={`translate(${cx.toFixed(1)} ${cy.toFixed(1)})`}>
      <circle r="15" fill={`url(#${id})`} />
      {pulse && (
        <circle r="6" fill="none" stroke={color} strokeWidth="1.5" className="glow-pulse" />
      )}
      <circle r="5.5" fill={color} />
      <circle r="5.5" fill={`url(#${id}-lit)`} />
    </g>
  );
}

function GlowPlot({
  id,
  accent,
  width,
  height,
  pad,
  base,
  times,
  series,
  modes,
  ticks,
  step,
  hoverIdx,
  x,
  y,
  formatY,
}: GlowPlotProps) {
  const lead = series[0];
  const tip = lead ? lastValue(lead.values) : -1;
  const hovering = hoverIdx !== null && times[hoverIdx] !== undefined;
  const cols = Math.ceil(width / GRID_DX);
  const rows = Math.ceil(height / GRID_DY);
  const cx = width / 2;

  return (
    <>
      <defs>
        {/* grid fades out upward and toward the sides */}
        <radialGradient id={`${id}-gm`} cx="50%" cy="100%" r="80%" fx="50%" fy="100%">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.45" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}-grid`}>
          <rect width={width} height={height} fill={`url(#${id}-gm)`} />
        </mask>
        <linearGradient id={`${id}-area`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={lead?.color} stopOpacity="0.32" />
          <stop offset="1" stopColor={lead?.color} stopOpacity="0" />
        </linearGradient>
        {/* lines fade toward the oldest sample, brightest at "now" */}
        {series.map((s, k) => (
          <linearGradient
            key={s.label}
            id={`${id}-l${k}`}
            gradientUnits="userSpaceOnUse"
            x1={pad.l}
            x2={width - pad.r}
            y1="0"
            y2="0"
          >
            <stop offset="0" stopColor={s.color} stopOpacity="0.18" />
            <stop offset="0.55" stopColor={s.color} stopOpacity="0.7" />
            <stop offset="1" stopColor={s.color} stopOpacity="1" />
          </linearGradient>
        ))}
        {series.map((s, k) => (
          <radialGradient key={s.label} id={`${id}-d${k}`}>
            <stop offset="0" stopColor={s.color} stopOpacity="0.5" />
            <stop offset="0.45" stopColor={s.color} stopOpacity="0.4" />
            <stop offset="0.7" stopColor={s.color} stopOpacity="0.14" />
            <stop offset="1" stopColor={s.color} stopOpacity="0" />
          </radialGradient>
        ))}
        {series.map((s, k) => (
          <linearGradient key={s.label} id={`${id}-d${k}-lit`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="0.45" stopColor="#fff" stopOpacity="0.3" />
            <stop offset="1" stopColor="#fff" stopOpacity="0.8" />
          </linearGradient>
        ))}
        <linearGradient id={`${id}-xh`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={accent} stopOpacity="0" />
          <stop offset="0.5" stopColor={accent} stopOpacity="0.55" />
          <stop offset="1" stopColor={accent} stopOpacity="0" />
        </linearGradient>
        <filter id={`${id}-blur`} x="-10%" y="-50%" width="120%" height="200%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
        <clipPath id={`${id}-reveal`}>
          <rect className="glow-reveal" width={width} height={height} />
        </clipPath>
      </defs>

      <g mask={`url(#${id}-grid)`} stroke={accent} strokeOpacity="0.22" strokeWidth="1">
        {Array.from({ length: cols * 2 + 1 }, (_, k) => {
          const gx = cx + (k - cols) * GRID_DX;
          return gx < 0 || gx > width ? null : (
            <line key={`v${k}`} x1={gx} x2={gx} y1={0} y2={base} />
          );
        })}
        {Array.from({ length: rows }, (_, k) => {
          const gy = base - k * GRID_DY;
          return gy < 0 ? null : <line key={`h${k}`} x1={0} x2={width} y1={gy} y2={gy} />;
        })}
      </g>

      {ticks.map((v) => (
        <text
          key={v}
          x={pad.l - 10}
          y={y(v) + 3}
          textAnchor="end"
          fontSize="10"
          className="num"
          fill={LABEL_FILL}
        >
          {formatY(v)}
        </text>
      ))}

      {modes && <ModeBand times={times} modes={modes} x={x} y={base + 10} step={step} />}

      <g clipPath={`url(#${id}-reveal)`}>
        {lead && <path d={areaPath(times, lead.values, x, y, base)} fill={`url(#${id}-area)`} />}
        {series.map((s) =>
          s.dashed ? null : (
            <path
              key={`g-${s.label}`}
              d={linePath(times, s.values, x, y)}
              fill="none"
              stroke={s.color}
              strokeOpacity="0.5"
              strokeWidth="6"
              strokeLinejoin="round"
              strokeLinecap="round"
              filter={`url(#${id}-blur)`}
            />
          ),
        )}
        {[...series].reverse().map((s) => {
          const k = series.indexOf(s);
          return (
            <path
              key={s.label}
              d={linePath(times, s.values, x, y)}
              fill="none"
              stroke={`url(#${id}-l${k})`}
              strokeWidth={s.dashed ? 1.6 : 2.6}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={s.dashed ? '4 4' : undefined}
            />
          );
        })}
      </g>

      {hovering ? (
        <g>
          <line
            x1={x(times[hoverIdx]!)}
            x2={x(times[hoverIdx]!)}
            y1={pad.t}
            y2={base}
            stroke={`url(#${id}-xh)`}
            strokeWidth="1.5"
          />
          {series.map((s, k) => {
            const v = s.values[hoverIdx];
            return v === null || v === undefined ? null : (
              <GlowDot
                key={s.label}
                id={`${id}-d${k}`}
                cx={x(times[hoverIdx]!)}
                cy={y(v)}
                color={s.color}
              />
            );
          })}
        </g>
      ) : (
        lead &&
        tip >= 0 && (
          <g className="glow-dot-in">
            <GlowDot
              id={`${id}-d0`}
              cx={x(times[tip]!)}
              cy={y(lead.values[tip]!)}
              color={lead.color}
              pulse
            />
          </g>
        )
      )}
    </>
  );
}
