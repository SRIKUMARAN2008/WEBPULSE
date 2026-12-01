import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';

/*
 * Cursor spotlight glow: a light that follows the pointer and lights up the borders of every
 * glow-enabled card near it, plus a soft fill under the pointer.
 *
 * Adapted to WebPulse's palette: besides the stock hues it can glow in the signal accent or in
 * the live network-mode colour (`--mode`, set by the shell), so the whole dashboard is graded
 * by the current mode. One shared pointer listener feeds every card (batched per frame), the
 * styles are injected once, and the glow stays hidden until a mouse or pen moves and when the
 * pointer leaves the window. Touch input is ignored, so scrolling is never blocked.
 */

export type GlowColor = 'accent' | 'mode' | 'blue' | 'purple' | 'green' | 'red' | 'orange';

/** Stock hues sweep from `base` across `spread` degrees as the pointer moves left to right. */
const glowHueMap = {
  blue: { base: 220, spread: 200 },
  purple: { base: 280, spread: 300 },
  green: { base: 120, spread: 200 },
  red: { base: 0, spread: 200 },
  orange: { base: 30, spread: 200 },
} as const;

const sizeMap = {
  sm: 'w-48 h-64',
  md: 'w-64 h-80',
  lg: 'w-80 h-96',
};

type GlowStyle = CSSProperties & Record<`--${string}`, string | number>;

/** The CSS variables that colour a glow element. */
export function glowColorVars(color: GlowColor): GlowStyle {
  if (color === 'accent') return { '--glow-color': 'var(--color-accent)' };
  if (color === 'mode') return { '--glow-color': 'var(--mode, var(--color-accent))' };
  const { base, spread } = glowHueMap[color];
  return {
    '--glow-color': `hsl(calc(${base} + var(--glow-xp, 0) * ${spread}) 100% 68%)`,
  };
}

/* ---------- shared pointer tracking ---------- */

const tracked = new Set<HTMLElement>();
let frame = 0;
let px = 0;
let py = 0;
let active = false;

function paint(el: HTMLElement) {
  el.style.setProperty('--glow-x', `${px.toFixed(1)}px`);
  el.style.setProperty('--glow-y', `${py.toFixed(1)}px`);
  el.style.setProperty('--glow-xp', (px / window.innerWidth).toFixed(3));
  el.style.setProperty('--glow-yp', (py / window.innerHeight).toFixed(3));
}

function flush() {
  frame = 0;
  for (const el of tracked) paint(el);
}

function setActive(on: boolean) {
  if (active === on) return;
  active = on;
  document.documentElement.toggleAttribute('data-glow-active', on);
}

function onMove(e: PointerEvent) {
  if (e.pointerType === 'touch') return;
  px = e.clientX;
  py = e.clientY;
  setActive(true);
  if (!frame) frame = requestAnimationFrame(flush);
}

const onLeave = () => setActive(false);

function track(el: HTMLElement) {
  if (tracked.size === 0) {
    document.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('blur', onLeave);
  }
  tracked.add(el);
  if (active) paint(el);
  return () => {
    tracked.delete(el);
    if (tracked.size > 0) return;
    document.removeEventListener('pointermove', onMove);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('blur', onLeave);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    setActive(false);
  };
}

/** Feeds the pointer position to `ref`'s element while it is mounted. */
export function useGlowTracking(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    return el ? track(el) : undefined;
  }, [ref]);
}

/* ---------- styles ---------- */

const glowCss = `
[data-glow] {
  --glow-border: 1px;
  --glow-size: 240px;
  --glow-radius: 16px;
}
[data-glow]::before,
[data-glow]::after,
[data-glow-outer]::before {
  pointer-events: none;
  content: "";
  position: absolute;
  inset: calc(var(--glow-border) * -1);
  border: var(--glow-border) solid transparent;
  border-radius: var(--glow-radius);
  background-attachment: fixed;
  background-size: calc(100% + 2 * var(--glow-border)) calc(100% + 2 * var(--glow-border));
  background-repeat: no-repeat;
  background-position: 50% 50%;
  -webkit-mask: linear-gradient(transparent, transparent), linear-gradient(white, white);
  -webkit-mask-clip: padding-box, border-box;
  -webkit-mask-composite: source-in;
  mask: linear-gradient(transparent, transparent), linear-gradient(white, white);
  mask-clip: padding-box, border-box;
  mask-composite: intersect;
  opacity: 0;
  transition: opacity 0.35s ease;
}
/* Coloured rim. */
[data-glow]::before,
[data-glow-outer]::before {
  background-image: radial-gradient(
    calc(var(--glow-size) * 0.75) calc(var(--glow-size) * 0.75) at var(--glow-x, -999px) var(--glow-y, -999px),
    var(--glow-color, var(--color-accent)),
    transparent 100%
  );
  filter: brightness(1.35);
}
/* Hot white core on the rim, right under the pointer. */
[data-glow]::after {
  background-image: radial-gradient(
    calc(var(--glow-size) * 0.4) calc(var(--glow-size) * 0.4) at var(--glow-x, -999px) var(--glow-y, -999px),
    rgb(255 255 255 / var(--glow-white, 0.75)),
    transparent 100%
  );
}
/* Soft bloom spilling outside the card. */
[data-glow-outer] {
  position: absolute;
  inset: 0;
  border-radius: var(--glow-radius);
  pointer-events: none;
  opacity: var(--glow-outer, 0.9);
  filter: blur(calc(var(--glow-border) * 10 + 6px));
}
[data-glow-outer]::before {
  inset: -10px;
  border-width: 10px;
  border-radius: calc(var(--glow-radius) + 10px);
  background-size: calc(100% + 20px) calc(100% + 20px);
}
:root[data-glow-active] [data-glow]::before,
:root[data-glow-active] [data-glow]::after,
:root[data-glow-active] [data-glow-outer]::before {
  opacity: 1;
}
@media (hover: none) {
  [data-glow]::before,
  [data-glow]::after,
  [data-glow-outer] {
    display: none;
  }
}
`;

/** Injects the glow stylesheet once (React 19 hoists and de-duplicates it by `href`). */
export function GlowStyles() {
  return (
    <style href="webpulse-spotlight-glow" precedence="default">
      {glowCss}
    </style>
  );
}

/** The blurred bloom layer. Render it as the first child of a `data-glow` element. */
export function GlowBloom() {
  return <div data-glow-outer aria-hidden />;
}

/* ---------- the card ---------- */

interface GlowCardProps {
  children?: ReactNode;
  className?: string;
  glowColor?: GlowColor;
  size?: keyof typeof sizeMap;
  width?: string | number;
  height?: string | number;
  /** When true, ignores `size` and uses width/height or className for sizing. */
  customSize?: boolean;
}

export function GlowCard({
  children,
  className = '',
  glowColor = 'accent',
  size = 'md',
  width,
  height,
  customSize = false,
}: GlowCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  useGlowTracking(cardRef);

  const style: GlowStyle = {
    ...glowColorVars(glowColor),
    '--glow-border': '2px',
    backgroundImage: `radial-gradient(
      var(--glow-size) var(--glow-size) at var(--glow-x, -999px) var(--glow-y, -999px),
      color-mix(in oklab, var(--glow-color) 12%, transparent),
      transparent
    )`,
    backgroundColor: 'color-mix(in oklab, var(--color-surface-2) 75%, transparent)',
    backgroundSize: 'calc(100% + 4px) calc(100% + 4px)',
    backgroundPosition: '50% 50%',
    backgroundAttachment: 'fixed',
    border: 'var(--glow-border) solid var(--color-line)',
    position: 'relative',
  };
  if (width !== undefined) style.width = typeof width === 'number' ? `${width}px` : width;
  if (height !== undefined) style.height = typeof height === 'number' ? `${height}px` : height;

  const sizing = customSize ? '' : `${sizeMap[size]} aspect-[3/4]`;

  return (
    <>
      <GlowStyles />
      <div
        ref={cardRef}
        data-glow
        style={style}
        className={`${sizing} relative grid grid-rows-[1fr_auto] gap-4 rounded-2xl p-4 shadow-[0_1rem_2rem_-1rem_black] backdrop-blur-[5px] ${className}`}
      >
        <GlowBloom />
        {children}
      </div>
    </>
  );
}
