import type { Evaluation } from '@webpulse/core';
import { useId, type CSSProperties } from 'react';
import { useSettings } from '../lib/settings';
import type { HistoryPoint } from '../stores/app';
import { areaPath, linePath, useChartWidth } from './charts';
import {
  AreaFill,
  FadeStroke,
  GlowBlur,
  GlowDot,
  GlowDotDefs,
  GlowGrid,
  LABEL_FILL,
  LABEL_STRONG,
  RevealClip,
} from './glow';
import { MODE_HEX, RISK_HEX } from './ui';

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
  height = 210,
}: {
  evaluation: Evaluation;
  history: HistoryPoint[];
  height?: number;
}) {
  const id = useId();
  const threshold = useSettings((s) => s.degradedLatencyMs);
  const { features: f, prediction: p } = evaluation;
  const horizon = p.horizonS;

  const [box, width] = useChartWidth<HTMLDivElement>();
  const pad = { l: 46, r: 16, t: 22, b: 24 };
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

  const accent = 'var(--color-accent)';
  const degraded = MODE_HEX.DEGRADED;
  // The panel is lit in the accent while things are calm and in the risk colour once they aren't.
  const glow = ok && p.status === 'OK' && p.category !== 'low' ? color : accent;
  const bottom = pad.t + plotH;
  const futureW = width - pad.r - xNow;

  return (
    <figure>
      <div className="glow-chart relative" style={{ '--glow': glow } as CSSProperties} ref={box}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label={`Latency over the last minute and the ${horizon}-second forecast. ${label}.`}
        >
          <defs>
            <AreaFill id={`${id}-past`} color={accent} />
            <FadeStroke id={`${id}-pastl`} color={accent} x1={pad.l} x2={xNow} />
            <linearGradient id={`${id}-fade`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.12" stopColor="#fff" stopOpacity="1" />
            </linearGradient>
            <mask id={`${id}-pastmask`}>
              <rect
                x={pad.l}
                y={0}
                width={xNow - pad.l}
                height={height}
                fill={`url(#${id}-fade)`}
              />
            </mask>
            {/* The future: a tint in the forecast colour that thins out with distance. */}
            <linearGradient
              id={`${id}-future`}
              gradientUnits="userSpaceOnUse"
              x1={xNow}
              x2={width - pad.r}
              y1="0"
              y2="0"
            >
              <stop offset="0" stopColor={color} stopOpacity="0.09" />
              <stop offset="1" stopColor={color} stopOpacity="0.02" />
            </linearGradient>
            <pattern
              id={`${id}-hatch`}
              width="7"
              height="7"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="7"
                stroke="#fff"
                strokeOpacity="0.05"
                strokeWidth="1"
              />
            </pattern>
            <linearGradient
              id={`${id}-cone`}
              gradientUnits="userSpaceOnUse"
              x1={xNow}
              x2={width - pad.r}
              y1="0"
              y2="0"
            >
              <stop offset="0" stopColor={color} stopOpacity="0.34" />
              <stop offset="1" stopColor={color} stopOpacity="0.08" />
            </linearGradient>
            <linearGradient id={`${id}-now`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#fff" stopOpacity="0.05" />
              <stop offset="0.6" stopColor="#fff" stopOpacity="0.45" />
              <stop offset="1" stopColor="#fff" stopOpacity="0.7" />
            </linearGradient>
            <GlowDotDefs id={`${id}-dot`} color={accent} />
            <GlowDotDefs id={`${id}-cross`} color={color} />
            <GlowBlur id={`${id}-blur`} />
            <GlowBlur id={`${id}-soft`} std={2.5} />
            <RevealClip id={`${id}-reveal`} width={xNow + 2} height={height} />
          </defs>

          <GlowGrid id={id} width={width} height={height} base={bottom} color={glow} />

          {/* The future: tinted and hatched, so it reads as not-yet-measured. */}
          <rect x={xNow} y={pad.t} width={futureW} height={plotH} fill={`url(#${id}-future)`} />
          <rect x={xNow} y={pad.t} width={futureW} height={plotH} fill={`url(#${id}-hatch)`} />
          {futureW > 80 && (
            <text
              x={xNow + 10}
              y={pad.t + 13}
              fontSize="9.5"
              letterSpacing="1.4"
              className="num"
              fill={LABEL_FILL}
            >
              NEXT {horizon} S
            </text>
          )}

          {/* Axis labels. */}
          {[0, 0.5].map((k) => (
            <text
              key={k}
              x={pad.l - 10}
              y={y(threshold * k) + 3}
              textAnchor="end"
              fontSize="10"
              className="num"
              fill={LABEL_FILL}
            >
              {Math.round(threshold * k)}
            </text>
          ))}

          {/* Degradation threshold: a glowing dashed rule with a pill label. */}
          <line
            x1={pad.l}
            x2={width - pad.r}
            y1={yThr}
            y2={yThr}
            stroke={degraded}
            strokeOpacity="0.55"
            strokeWidth="3"
            filter={`url(#${id}-soft)`}
          />
          <line
            x1={pad.l}
            x2={width - pad.r}
            y1={yThr}
            y2={yThr}
            stroke={degraded}
            strokeOpacity="0.85"
            strokeDasharray="6 5"
          />
          <text
            x={pad.l - 10}
            y={yThr + 3}
            textAnchor="end"
            fontSize="10"
            fontWeight="600"
            className="num"
            fill={degraded}
          >
            {threshold}
          </text>
          <g transform={`translate(${pad.l + 6} ${yThr - 18})`}>
            <rect
              width="64"
              height="14"
              rx="7"
              fill={degraded}
              fillOpacity="0.14"
              stroke={degraded}
              strokeOpacity="0.4"
            />
            <text
              x="32"
              y="10"
              textAnchor="middle"
              fontSize="8.5"
              letterSpacing="1.2"
              className="num"
              fill={degraded}
            >
              DEGRADED
            </text>
          </g>

          {/* The measured past: area, glow and a line that brightens toward now. */}
          <g clipPath={`url(#${id}-reveal)`}>
            <g mask={`url(#${id}-pastmask)`}>
              <path d={areaPath(times, lat, x, y, bottom)} fill={`url(#${id}-past)`} />
              <path
                d={linePath(times, lat, x, y)}
                fill="none"
                stroke={accent}
                strokeOpacity="0.5"
                strokeWidth="6"
                strokeLinejoin="round"
                strokeLinecap="round"
                filter={`url(#${id}-blur)`}
              />
            </g>
            <path
              d={linePath(times, lat, x, y)}
              fill="none"
              stroke={`url(#${id}-pastl)`}
              strokeWidth="2.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>

          {/* The forecast: a glowing cone and a dashed centre line. */}
          {ok && (
            <g style={{ transition: 'opacity 0.4s' }}>
              <path d={cone} fill={`url(#${id}-cone)`} />
              <path d={cone} fill="none" stroke={color} strokeOpacity="0.25" strokeWidth="1" />
              <path
                d={mid}
                fill="none"
                stroke={color}
                strokeOpacity="0.55"
                strokeWidth="6"
                strokeLinecap="round"
                filter={`url(#${id}-blur)`}
              />
              <path
                d={mid}
                fill="none"
                stroke={color}
                strokeWidth="2.2"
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
                  <GlowDot
                    id={`${id}-cross`}
                    cx={x(now + crossing * 1000)}
                    cy={yThr}
                    color={color}
                    size={0.7}
                  />
                </g>
              )}
            </g>
          )}

          {/* Now. */}
          <line
            x1={xNow}
            x2={xNow}
            y1={pad.t - 6}
            y2={bottom}
            stroke={`url(#${id}-now)`}
            strokeWidth="1.25"
          />
          {f.ewmaLatencyMs !== null && (
            <g className="glow-dot-in">
              <GlowDot id={`${id}-dot`} cx={xNow} cy={y(f.ewmaLatencyMs)} color={accent} pulse />
            </g>
          )}

          <text x={pad.l} y={height - 6} fontSize="10" className="num" fill={LABEL_FILL}>
            −{PAST_S}s
          </text>
          <text
            x={pad.l + (xNow - pad.l) / 2}
            y={height - 6}
            textAnchor="middle"
            fontSize="10"
            className="num"
            fill={LABEL_FILL}
          >
            −{PAST_S / 2}s
          </text>
          <text
            x={xNow}
            y={height - 6}
            textAnchor="middle"
            fontSize="10"
            fontWeight="600"
            className="num"
            fill={LABEL_STRONG}
          >
            now
          </text>
          <text
            x={width - pad.r}
            y={height - 6}
            textAnchor="end"
            fontSize="10"
            className="num"
            fill={LABEL_FILL}
          >
            +{horizon}s
          </text>
        </svg>
      </div>
      <figcaption className="mt-2.5 flex items-center gap-2 text-xs text-muted">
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
