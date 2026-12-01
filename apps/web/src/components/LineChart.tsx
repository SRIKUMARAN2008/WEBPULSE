import type { NetworkMode } from '@webpulse/core';
import { MODE_HEX } from './ui';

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

/** Lightweight multi-series SVG line chart with an optional mode band underneath. */
export function LineChart({ title, times, series, yMax, formatY, modes, height = 170 }: Props) {
  const width = 640;
  const pad = { l: 48, r: 12, t: 10, b: modes ? 22 : 12 };
  const start = times[0] ?? 0;
  const end = times[times.length - 1] ?? 1;
  const span = Math.max(1, end - start);
  const dataMax = Math.max(
    0,
    ...series.flatMap((s) => s.values.filter((v): v is number => v !== null)),
  );
  const top = yMax ?? Math.max(1, dataMax * 1.15);
  const x = (t: number) => pad.l + ((t - start) / span) * (width - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - Math.min(v, top) / top) * (height - pad.t - pad.b);

  const path = (values: (number | null)[]) => {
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
  };

  const step = times.length > 1 ? (width - pad.l - pad.r) / (times.length - 1) : 0;
  const ticks = [0, 0.5, 1].map((f) => top * f);

  return (
    <figure>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label={title}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--color-line)"
              strokeDasharray="2 4"
            />
            <text
              x={pad.l - 6}
              y={y(v) + 3}
              textAnchor="end"
              fontSize="10"
              className="num fill-faint"
            >
              {formatY(v)}
            </text>
          </g>
        ))}
        {modes?.map((m, i) => (
          <rect
            key={i}
            x={x(times[i]!)}
            y={height - pad.b + 8}
            width={Math.max(step, 1) + 0.5}
            height={6}
            fill={MODE_HEX[m]}
          />
        ))}
        {series.map((s) => (
          <path
            key={s.label}
            d={path(s.values)}
            fill="none"
            stroke={s.color}
            strokeWidth={s.dashed ? 1.5 : 2}
            strokeDasharray={s.dashed ? '4 3' : undefined}
          />
        ))}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {series.map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span
              className="inline-block h-0 w-4 border-t-2"
              style={{ borderColor: s.color, borderStyle: s.dashed ? 'dashed' : 'solid' }}
            />
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
