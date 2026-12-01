import { clsx } from 'clsx';
import type { ComponentProps } from 'react';

export interface LoaderSpinnerProps extends Omit<ComponentProps<'div'>, 'children'> {
  size?: number;
  color?: string;
  borderWidth?: number;
  /** Seconds per turn. */
  duration?: number;
}

/**
 * A spinning ring. Pure CSS (Tailwind's `animate-spin`) so the boot screen and the route fallback
 * don't pull an animation library into the main bundle.
 */
export function LoaderSpinner({
  className,
  size = 40,
  color = 'currentColor',
  borderWidth = 4,
  duration = 1,
  style,
  ...props
}: LoaderSpinnerProps) {
  return (
    <div
      className={clsx('animate-spin rounded-full', className)}
      style={{
        width: size,
        height: size,
        border: `${borderWidth}px solid transparent`,
        borderTopColor: color,
        borderRightColor: color,
        animationDuration: `${duration}s`,
        ...style,
      }}
      {...props}
    />
  );
}

export default LoaderSpinner;
