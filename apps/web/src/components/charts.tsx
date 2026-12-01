import type { PredictionOk } from '@webpulse/core';
import type { HistoryPoint } from '../stores/app';
import { MODE_HEX, RISK_STYLE } from './ui';

/** Semicircle gauge for forecast risk (0..1). */
export function RiskGauge({ prediction }: { prediction: PredictionOk }) {
  const r = 52;
  const circumference = Math.PI * r;
  const filled = circumference * prediction.risk;
  return (
    <svg
      viewBox="0 0 128 74"
      className="w-40"
      role="img"
      aria-label={`Forecast risk ${Math.round(prediction.risk * 100)} percent, ${prediction.category}`}
    >
      <path
        d="M12 66 A52 52 0 0 1 116 66"
        fill="none"
        stroke="var(--color-line)"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <path
        d="M12 66 A52 52 0 0 1 116 66"
        fill="none"
        stroke="currentColor"
        className={RISK_STYLE[prediction.category]}
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={`${filled} ${circumference}`}
      />
      <text
        x="64"
        y="58"
        textAnchor="middle"
        className="fill-ink num"
        fontSize="22"
        fontWeight="700"
      >
        {Math.round(prediction.risk * 100)}%
      </text>
    </svg>
  );
}

interface TimelineProps {
  points: HistoryPoint[];
  /** Window shown, in ms, ending now. */
  windowMs?: number;
  height?: number;
}

/**
 * Latency (line, left scale) and forecast risk (dashed, 0–100%) over time, over a band coloured
 * by network mode. Plain SVG keeps it light enough to update every second.
 */
export function NetworkTimeline({ points, windowMs = 120_000, height = 160 }: TimelineProps) {
  const width = 600;
  const pad = { l: 40, r: 36, t: 8, b: 20 };
  const now = points.length ? points[points.length - 1]!.t : Date.now();
  const start = now - windowMs;
  const visible = points.filter((p) => p.t >= start);
  const maxLatency = Math.max(500, ...visible.map((p) => p.latencyMs ?? 0)) * 1.1;
  const x = (t: number) => pad.l + ((t - start) / windowMs) * (width - pad.l - pad.r);
  const yLat = (v: number) => pad.t + (1 - v / maxLatency) * (height - pad.t - pad.b);
  const yRisk = (v: number) => pad.t + (1 - v) * (height - pad.t - pad.b);

  const path = (pick: (p: HistoryPoint) => number | null, y: (v: number) => number) => {
    let d = '';
    let pen = false;
    for (const p of visible) {
      const v = pick(p);
      if (v === null) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  const step = visible.length > 1 ? (width - pad.l - pad.r) / (windowMs / 1000) : 0;
  const ticks = [0, 0.5, 1].map((f) => Math.round(maxLatency * f));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full"
      role="img"
      aria-label="Latency and forecast risk over the last two minutes"
    >
      {visible.map((p) => (
        <rect
          key={p.t}
          x={x(p.t)}
          y={height - pad.b + 4}
          width={Math.max(step, 1) + 0.5}
          height={6}
          fill={MODE_HEX[p.mode]}
          opacity={0.85}
        />
      ))}
      {ticks.map((v) => (
        <g key={v}>
          <line
            x1={pad.l}
            x2={width - pad.r}
            y1={yLat(v)}
            y2={yLat(v)}
            stroke="var(--color-line)"
            strokeDasharray="2 4"
          />
          <text
            x={pad.l - 6}
            y={yLat(v) + 3}
            textAnchor="end"
            fontSize="10"
            className="fill-faint num"
          >
            {v}
          </text>
        </g>
      ))}
      <text x={width - pad.r + 6} y={yRisk(1) + 3} fontSize="10" className="fill-faint num">
        100%
      </text>
      <text x={width - pad.r + 6} y={yRisk(0) + 3} fontSize="10" className="fill-faint num">
        0%
      </text>
      <path
        d={path((p) => p.risk, yRisk)}
        fill="none"
        stroke="#f472b6"
        strokeWidth="1.5"
        strokeDasharray="4 3"
      />
      <path
        d={path((p) => p.latencyMs, yLat)}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="2"
      />
    </svg>
  );
}

export function TimelineLegend() {
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      <span className="flex items-center gap-1.5">
        <span className="h-0.5 w-4 bg-accent" />
        Latency (EWMA, ms)
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-0 w-4 border-t-2 border-dashed border-pink-400" />
        Forecast risk
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-1.5 w-4 bg-gradient-to-r from-mode-healthy via-mode-degraded to-mode-offline" />
        Mode
      </span>
    </div>
  );
}
