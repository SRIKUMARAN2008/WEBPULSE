import { AnimatePresence, motion, useReducedMotion, type MotionProps } from 'motion/react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/*
 * Third-party component, credited in the README: Magic UI's "Animated List"
 * (https://magicui.design/docs/components/animated-list, MIT). The item animation (a spring
 * scale-in from the top edge, with `layout` so older rows slide down) is Magic UI's. Changed for
 * a live feed: the original reveals a fixed set of children one per second as a demo; here the
 * children are the real, newest-first events, so the list renders them as they arrive. Rows that
 * are already there on mount don't animate, and with reduced motion nothing does.
 */

const ITEM_ANIMATION: MotionProps = {
  initial: { scale: 0, opacity: 0 },
  animate: { scale: 1, opacity: 1, originY: 0 },
  exit: { scale: 0, opacity: 0 },
  transition: { type: 'spring', stiffness: 350, damping: 40 },
};

export function AnimatedListItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduce = useReducedMotion();
  return (
    <motion.li {...(reduce ? {} : ITEM_ANIMATION)} layout={!reduce} className={className}>
      {children}
    </motion.li>
  );
}

/** An ordered list whose new rows spring in. Give each child `AnimatedListItem` a stable key. */
export function AnimatedList({ children, className, ...props }: ComponentProps<'ol'>) {
  return (
    <ol className={cn('relative', className)} {...props}>
      <AnimatePresence initial={false}>{children}</AnimatePresence>
    </ol>
  );
}
