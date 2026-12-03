import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { useRef, useSyncExternalStore, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/*
 * Landing-page hero: a "monitor" that starts tipped back away from the reader and comes upright
 * as the page scrolls, while the headline above it drifts up and out of the way. Written for
 * WebPulse on `motion/react`'s scroll-linked values. On narrow screens the screen starts smaller,
 * so it fits; with reduced motion everything renders flat and still.
 */

type ScrollOffset = NonNullable<Parameters<typeof useScroll>[0]>['offset'];

const NARROW = '(max-width: 768px)';

/** True below the `md` breakpoint, where the screen is shorter. */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mq = matchMedia(NARROW);
      mq.addEventListener('change', notify);
      return () => mq.removeEventListener('change', notify);
    },
    () => matchMedia(NARROW).matches,
    () => false,
  );
}

/** Layered shadow under the screen: tight contact shadow plus a long, soft falloff. */
const SCREEN_SHADOW =
  '0 2px 6px rgb(0 0 0 / 0.35), 0 12px 28px rgb(0 0 0 / 0.3), 0 40px 60px rgb(0 0 0 / 0.22), 0 110px 90px rgb(0 0 0 / 0.12)';

export function TiltScreen({
  title,
  children,
  className,
  offset = ['start end', 'end start'],
}: {
  /** Shown above the screen; drifts upward as the screen comes upright. */
  title: ReactNode;
  /** What the screen shows. */
  children: ReactNode;
  /** Overrides the outer height and padding, which set how far the effect scrolls. */
  className?: string;
  /** Scroll range of the effect, as `useScroll` offsets. A top-of-page hero wants `['start start', 'end end']`. */
  offset?: ScrollOffset;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const still = useReducedMotion() ?? false;
  const narrow = useNarrow();
  const { scrollYProgress } = useScroll({ target: stageRef, offset });

  // Upright by 80% of the range, so the screen rests flat for the last stretch of scrolling.
  const tilt = useTransform(scrollYProgress, [0, 0.8], still ? [0, 0] : [22, 0], {
    clamp: true,
  });
  const scale = useTransform(
    scrollYProgress,
    [0, 0.8],
    still ? [1, 1] : narrow ? [0.72, 0.92] : [1.04, 1],
    { clamp: true },
  );
  const titleY = useTransform(scrollYProgress, [0, 1], still ? [0, 0] : [0, -110]);

  return (
    <div
      ref={stageRef}
      className={cn(
        'relative flex h-[58rem] items-center justify-center px-2 md:h-[78rem] md:px-16',
        className,
      )}
    >
      <div className="relative w-full py-12 [perspective:1100px] md:py-36">
        <motion.div style={{ y: titleY }} className="mx-auto max-w-5xl text-center">
          {title}
        </motion.div>
        <motion.div
          style={{ rotateX: tilt, scale, transformOrigin: '50% 0%', boxShadow: SCREEN_SHADOW }}
          className="mx-auto -mt-10 h-[29rem] w-full max-w-5xl rounded-[28px] border-[3px] border-line-strong bg-surface-2 p-2 md:h-[39rem] md:p-5"
        >
          <div className="h-full w-full overflow-hidden rounded-[18px] bg-surface md:p-4">
            {children}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
