import { motion, useReducedMotion, useScroll, useTransform, type MotionValue } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/*
 * Third-party component, credited in the README: Aceternity UI's "Container Scroll Animation"
 * (https://ui.aceternity.com/components/container-scroll-animation). A tilted screen that straightens and settles as the page
 * scrolls past it. Ported to `motion/react` (framer-motion's current package name, already a
 * dependency) and WebPulse's dark palette. With reduced motion the card renders flat and still.
 */

const MOBILE_QUERY = '(max-width: 768px)';

type ScrollOffset = NonNullable<Parameters<typeof useScroll>[0]>['offset'];

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setMobile(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return mobile;
}

export function ContainerScroll({
  titleComponent,
  children,
  className,
  offset,
}: {
  titleComponent: ReactNode;
  children: ReactNode;
  /** Overrides the outer height/padding, which sets how much scroll the effect spans. */
  className?: string;
  /**
   * When the effect starts and ends. The default suits a mid-page block; a hero at the top of
   * the page wants `['start start', 'end end']` so it starts tilted and settles as you scroll.
   */
  offset?: ScrollOffset;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: containerRef, offset });
  const isMobile = useIsMobile();
  const still = useReducedMotion() ?? false;

  const rotate = useTransform(scrollYProgress, [0, 1], still ? [0, 0] : [20, 0]);
  const scale = useTransform(
    scrollYProgress,
    [0, 1],
    still ? [1, 1] : isMobile ? [0.7, 0.9] : [1.05, 1],
  );
  const translate = useTransform(scrollYProgress, [0, 1], still ? [0, 0] : [0, -100]);

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative flex h-[60rem] items-center justify-center p-2 md:h-[80rem] md:p-20',
        className,
      )}
    >
      <div className="relative w-full py-10 md:py-40" style={{ perspective: '1000px' }}>
        <Header translate={translate} titleComponent={titleComponent} />
        <Card rotate={rotate} scale={scale}>
          {children}
        </Card>
      </div>
    </div>
  );
}

export function Header({
  translate,
  titleComponent,
}: {
  translate: MotionValue<number>;
  titleComponent: ReactNode;
}) {
  return (
    <motion.div style={{ translateY: translate }} className="mx-auto max-w-5xl text-center">
      {titleComponent}
    </motion.div>
  );
}

export function Card({
  rotate,
  scale,
  children,
}: {
  rotate: MotionValue<number>;
  scale: MotionValue<number>;
  children: ReactNode;
}) {
  return (
    <motion.div
      style={{
        rotateX: rotate,
        scale,
        boxShadow:
          '0 0 #0000004d, 0 9px 20px #0000004a, 0 37px 37px #00000042, 0 84px 50px #00000026, 0 149px 60px #0000000a, 0 233px 65px #00000003',
      }}
      className="mx-auto -mt-12 h-[30rem] w-full max-w-5xl rounded-[30px] border-4 border-line-strong bg-surface-2 p-2 md:h-[40rem] md:p-6"
    >
      <div className="h-full w-full overflow-hidden rounded-2xl bg-surface md:p-4">{children}</div>
    </motion.div>
  );
}
