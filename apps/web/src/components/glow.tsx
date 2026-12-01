/**
 * Building blocks for the Peak-chart "glow" look shared by LineChart's glow variant, the Overview
 * forecast horizon and the two-minute timeline. Each chart sits in a `.glow-chart` panel (see
 * index.css), which is always near-black, so colours here are fixed light tones, not theme tokens.
 */

export const GRID_DX = 40;
export const GRID_DY = 32;
/** Axis labels on the dark panel. */
export const LABEL_FILL = 'rgb(206 214 236 / 0.6)';
/** Emphasised labels ("now") on the dark panel. */
export const LABEL_STRONG = 'rgb(236 240 252 / 0.92)';

/** Last index holding a value, or -1. */
export function lastValue(values: (number | null)[]) {
  for (let k = values.length - 1; k >= 0; k--) if (values[k] !== null) return k;
  return -1;
}

/** A grid lit from the bottom centre that fades out upward and toward the sides. */
export function GlowGrid({
  id,
  width,
  height,
  base,
  color,
}: {
  id: string;
  width: number;
  height: number;
  /** Bottom edge of the grid; horizontal lines step up from here. */
  base: number;
  color: string;
}) {
  const cols = Math.ceil(width / GRID_DX);
  const rows = Math.ceil(height / GRID_DY);
  const cx = width / 2;
  return (
    <>
      <defs>
        <radialGradient id={`${id}-gm`} cx="50%" cy="100%" r="80%" fx="50%" fy="100%">
          <stop offset="0" stopColor="#fff" stopOpacity="1" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.45" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}-grid`}>
          <rect width={width} height={height} fill={`url(#${id}-gm)`} />
        </mask>
      </defs>
      <g mask={`url(#${id}-grid)`} stroke={color} strokeOpacity="0.22" strokeWidth="1">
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
    </>
  );
}

/** Soft blur used under a line to make it glow. */
export function GlowBlur({ id, std = 4 }: { id: string; std?: number }) {
  return (
    <filter id={id} x="-10%" y="-50%" width="120%" height="200%">
      <feGaussianBlur stdDeviation={std} />
    </filter>
  );
}

/** Horizontal stroke gradient: faint at the oldest sample, brightest at the right edge. */
export function FadeStroke({
  id,
  color,
  x1,
  x2,
}: {
  id: string;
  color: string;
  x1: number;
  x2: number;
}) {
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x1} x2={x2} y1="0" y2="0">
      <stop offset="0" stopColor={color} stopOpacity="0.18" />
      <stop offset="0.55" stopColor={color} stopOpacity="0.7" />
      <stop offset="1" stopColor={color} stopOpacity="1" />
    </linearGradient>
  );
}

/** Vertical gradient for an area under a line. */
export function AreaFill({
  id,
  color,
  opacity = 0.32,
}: {
  id: string;
  color: string;
  opacity?: number;
}) {
  return (
    <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stopColor={color} stopOpacity={opacity} />
      <stop offset="1" stopColor={color} stopOpacity="0" />
    </linearGradient>
  );
}

/** Vertical crosshair gradient, brightest in the middle. */
export function CrosshairFill({ id, color }: { id: string; color: string }) {
  return (
    <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stopColor={color} stopOpacity="0" />
      <stop offset="0.5" stopColor={color} stopOpacity="0.55" />
      <stop offset="1" stopColor={color} stopOpacity="0" />
    </linearGradient>
  );
}

/** Gradients a GlowDot with this `id` needs: `${id}` (halo) and `${id}-lit` (body light). */
export function GlowDotDefs({ id, color }: { id: string; color: string }) {
  return (
    <>
      <radialGradient id={id}>
        <stop offset="0" stopColor={color} stopOpacity="0.5" />
        <stop offset="0.45" stopColor={color} stopOpacity="0.4" />
        <stop offset="0.7" stopColor={color} stopOpacity="0.14" />
        <stop offset="1" stopColor={color} stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-lit`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#fff" stopOpacity="0" />
        <stop offset="0.45" stopColor="#fff" stopOpacity="0.3" />
        <stop offset="1" stopColor="#fff" stopOpacity="0.8" />
      </linearGradient>
    </>
  );
}

/** A glowing dot like the Peak chart's: soft halo, coloured body lit from below. */
export function GlowDot({
  id,
  cx,
  cy,
  color,
  pulse,
  size = 1,
}: {
  id: string;
  cx: number;
  cy: number;
  color: string;
  pulse?: boolean;
  size?: number;
}) {
  return (
    <g transform={`translate(${cx.toFixed(1)} ${cy.toFixed(1)})`}>
      <circle r={15 * size} fill={`url(#${id})`} />
      {pulse && (
        <circle r={6 * size} fill="none" stroke={color} strokeWidth="1.5" className="glow-pulse" />
      )}
      <circle r={5.5 * size} fill={color} />
      <circle r={5.5 * size} fill={`url(#${id}-lit)`} />
    </g>
  );
}

/** Clip that sweeps open from the left once, when the chart mounts. */
export function RevealClip({ id, width, height }: { id: string; width: number; height: number }) {
  return (
    <clipPath id={id}>
      <rect className="glow-reveal" width={width} height={height} />
    </clipPath>
  );
}
