import { useEffect, useRef } from 'react';

/** CSS equivalent of an ease-in-out quad curve. */
const EASE_IN_OUT_QUAD = 'cubic-bezier(0.455, 0.03, 0.515, 0.955)';

/*
 * Draws an SVG path from left to right the first time its section is a third in view, the way a
 * monitor traces a signal. The path is normalised to length 1 (`pathLength`), hidden with a dash
 * offset, and revealed with the browser's own Web Animations API, so no animation library is
 * needed. An IntersectionObserver starts it, like the page's other reveals (it also sees Lenis
 * smooth scrolling). With reduced motion the path is simply shown.
 */
export function useTraceDraw<T extends SVGGeometryElement>() {
  const pathRef = useRef<T>(null);
  useEffect(() => {
    const path = pathRef.current;
    if (!path || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    path.setAttribute('pathLength', '1');
    path.style.strokeDasharray = '1';
    path.style.strokeDashoffset = '1';
    let anim: Animation | null = null;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        anim = path.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
          duration: 1600,
          easing: EASE_IN_OUT_QUAD,
          fill: 'forwards',
        });
      },
      { threshold: 0.35 },
    );
    io.observe(path.closest('section') ?? path);
    return () => {
      io.disconnect();
      anim?.cancel();
      path.removeAttribute('pathLength');
      path.style.strokeDasharray = '';
      path.style.strokeDashoffset = '';
    };
  }, []);
  return pathRef;
}
