import type { Evaluation } from '@webpulse/core';
import { useId } from 'react';
import { useSettings } from '../lib/settings';
import type { HistoryPoint } from '../stores/app';
import { areaPath, linePath, useChartWidth } from './charts';
import { RISK_HEX } from './ui';

const PAST_S = 60;

/**
 * The thesis of WebPulse in one picture: the last minute of latency runs up to "now", and the
 * forecast continues it into the next few seconds as a widening cone, against the degradation
 * threshold. When the cone crosses the line, the crossing is marked: that is the warning the app
 * acts on before the network actually fails.
 */
export function ForecastHorizon({
  evaluation,
  history,
  height = 190,
}: {
  evaluation: Evaluation;
  history: HistoryPoint[];
  height?: number;
}) {
  const id = useId();
  const threshold = useSettings((s) => s.degradedLatencyMs);
  const { features: f, prediction: p } = evaluation;
  const horizon = p.horizonS;

  const [box, width] = useChartWidth<HTMLElement>();
  const pad = { l: 40, r: 12, t: 14, b: 22 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const span = PAST_S + horizon;
  const now = history.length ? history[history.length - 1]!.t : evaluation.features.t;
  const x = (tMs: number) => pad.l + ((tMs - (now - PAST_S * 1000)) / (span * 1000)) * plotW;
  const xNow = x(now);

  const visible = history.filter((h) => h.t >= now - PAST_S * 1000);
  const times = visible.map((h) => h.t);
  const lat = visible.map((h) => h.latencyMs);

  // Projection: the current smoothed latency carried forward along the measured trend, with a
  // band that widens with time and with how unsure the forecast is.
  const ok = p.status === 'OK' && f.ewmaLatencyMs !== null;
  const base = f.ewmaLatencyMs ?? 0;
  const slope = f.latencySlopeMsPerS ?? 0;
  const spread = (f.jitterMs ?? 0) + base * 0.08;
  const unsure = ok ? 1.6 - p.confidence : 1;
  const steps = 16;
  const proj = Array.from({ length: steps + 1 }, (_, i) => {
    const s = (i / steps) * horizon;
    const mid = Math.max(0, base + slope * s);
    const half = spread * (0.35 + (s / horizon) * 1.4) * unsure;
    return { t: now + s * 1000, mid, lo: Math.max(0, mid - half), hi: mid + half };
  });

  const dataMax = Math.max(0, ...lat.map((v) => v ?? 0));
  const projMax = ok ? Math.max(...proj.map((q) => q.hi)) : 0;
  const yMax = Math.min(Math.max(threshold * 1.3, dataMax * 1.12, projMax * 1.05), threshold * 6);
  const y = (v: number) => pad.t + (1 - Math.min(v, yMax) / yMax) * plotH;
  const yThr = y(threshold);

  const color = p.status === 'OK' ? RISK_HEX[p.category] : 'var(--color-faint)';
  const tts = p.status === 'OK' ? p.timeToThresholdS : null;
  const crossing = ok && tts !== null && tts > 0 && tts <= horizon ? tts : null;
  const above = ok && base >= threshold;

  const cone =
    `M${proj.map((q) => `${x(q.t).toFixed(1)},${y(q.hi).toFixed(1)}`).join('L')}` +
    `L${proj
      .slice()
      .reverse()
      .map((q) => `${x(q.t).toFixed(1)},${y(q.lo).toFixed(1)}`)
      .join('L')}Z`;
  const mid = `M${proj.map((q) => `${x(q.t).toFixed(1)},${y(q.mid).toFixed(1)}`).join('L')}`;

  const label =
    p.status !== 'OK'
      ? 'Not enough samples for a forecast yet'
      : above
        ? `Latency is above the ${threshold} ms threshold now`
        : crossing !== null
          ? `Forecast crosses ${threshold} ms in about ${Math.max(1, Math.round(crossing))} s`
          : `Forecast stays under ${threshold} ms for the next ${horizon} s`;

  return (
    <figure className="relative" ref={box}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full select-none"
        role="img"
        aria-label={`Latency over the last minute and the ${horizon}-second forecast. ${label}.`}
      >
        <defs>
          <linearGradient id={`${id}-past`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.22" />
            <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${id}-fade`} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0" />
            <stop offset="0.12" stopColor="var(--color-accent)" stopOpacity="1" />
          </linearGradient>
          <pattern
            id={`${id}-hatch`}
            width="6"
            height="6"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-line)" strokeWidth="1" />
          </pattern>
          <mask id={`${id}-pastmask`}>
            <rect x={pad.l} y={0} width={xNow - pad.l} height={height} fill={`url(#${id}-fade)`} />
          </mask>
        </defs>

        {/* The future: hatched, so it reads as not-yet-measured. */}
        <rect
          x={xNow}
          y={pad.t}
          width={width - pad.r - xNow}
          height={plotH}
          fill={`url(#${id}-hatch)`}
          opacity="0.7"
        />
        {width - pad.r - xNow > 80 && (
          <text
            x={xNow + 8}
            y={pad.t + 11}
            fontSize="9.5"
            letterSpacing="1.4"
            className="num fill-faint"
          >
            NEXT {horizon} S
          </text>
        )}

        {/* Gridlines. */}
        {[0, 0.5].map((k) => (
          <g key={k}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={y(threshold * k)}
              y2={y(threshold * k)}
              stroke="var(--color-line)"
              strokeDasharray="2 5"
            />
            <text
              x={pad.l - 8}
              y={y(threshold * k) + 3}
              textAnchor="end"
              fontSize="10"
              className="num fill-faint"
            >
              {Math.round(threshold * k)}
            </text>
          </g>
        ))}

        {/* Degradation threshold. */}
        <line
          x1={pad.l}
          x2={width - pad.r}
          y1={yThr}
          y2={yThr}
          stroke="var(--color-mode-degraded)"
          strokeOpacity="0.7"
          strokeDasharray="6 4"
        />
        <text
          x={pad.l - 8}
          y={yThr + 3}
          textAnchor="end"
          fontSize="10"
          className="num fill-mode-degraded"
        >
          {threshold}
        </text>
        <text
          x={pad.l + 6}
          y={yThr - 6}
          fontSize="9.5"
          letterSpacing="1.2"
          className="num fill-mode-degraded"
        >
          DEGRADED
        </text>

        {/* The measured past. */}
        <g mask={`url(#${id}-pastmask)`}>
          <path d={areaPath(times, lat, x, y, pad.t + plotH)} fill={`url(#${id}-past)`} />
          <path
            d={linePath(times, lat, x, y)}
            fill="none"
            stroke="var(--color-accent)"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </g>

        {/* The forecast. */}
        {ok && (
          <g style={{ transition: 'opacity 0.4s' }}>
            <path d={cone} fill={color} fillOpacity="0.14" />
            <path
              d={mid}
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeDasharray="5 4"
              strokeLinecap="round"
            />
            {crossing !== null && (
              <g>
                <circle
                  cx={x(now + crossing * 1000)}
                  cy={yThr}
                  r="9"
                  fill={color}
                  fillOpacity="0.18"
                  className="forecast-ping"
                />
                <circle
                  cx={x(now + crossing * 1000)}
                  cy={yThr}
                  r="3.5"
                  fill={color}
                  stroke="var(--color-surface)"
                  strokeWidth="1.5"
                />
              </g>
            )}
          </g>
        )}

        {/* Now. */}
        <line
          x1={xNow}
          x2={xNow}
          y1={pad.t - 4}
          y2={pad.t + plotH}
          stroke="var(--color-ink)"
          strokeOpacity="0.35"
        />
        {f.ewmaLatencyMs !== null && (
          <circle
            cx={xNow}
            cy={y(f.ewmaLatencyMs)}
            r="4"
            fill="var(--color-accent)"
            stroke="var(--color-surface)"
            strokeWidth="2"
          />
        )}

        <text x={pad.l} y={height - 5} fontSize="10" className="num fill-faint">
          −{PAST_S}s
        </text>
        <text x={xNow} y={height - 5} textAnchor="middle" fontSize="10" className="num fill-ink">
          now
        </text>
        <text
          x={width - pad.r}
          y={height - 5}
          textAnchor="end"
          fontSize="10"
          className="num fill-faint"
        >
          +{horizon}s
        </text>
      </svg>
      <figcaption className="mt-1 flex items-center gap-2 text-xs text-muted">
        <span
          className="inline-block h-0 w-4 border-t-2 border-dashed"
          style={{ borderColor: color }}
          aria-hidden
        />
        {label}
      </figcaption>
    </figure>
  );
}
