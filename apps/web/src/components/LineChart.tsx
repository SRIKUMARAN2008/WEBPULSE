import type { NetworkMode } from '@webpulse/core';
import { useId } from 'react';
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
}

/**
 * Lightweight multi-series SVG line chart: first series gets a soft area fill, an optional
 * mode band sits under the plot, and a crosshair tooltip reads out every series.
 */
export function LineChart({ title, times, series, yMax, formatY, modes, height = 190 }: Props) {
  const id = useId();
  const [box, width] = useChartWidth<HTMLDivElement>();
  const pad = { l: 46, r: 10, t: 10, b: modes ? 24 : 12 };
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

  return (
    <figure>
      <div className="relative" ref={box}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full touch-none select-none"
          role="img"
          aria-label={title}
          onPointerMove={hover.onPointerMove}
          onPointerLeave={hover.onPointerLeave}
        >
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
