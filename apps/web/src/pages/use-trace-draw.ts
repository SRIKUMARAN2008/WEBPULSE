import { animate } from 'animejs/animation';
import { createDrawable } from 'animejs/svg';
import { useEffect, useRef } from 'react';

/*
 * anime.js (https://animejs.com, MIT): draws an SVG path from left to right the first time its
 * section is a third in view, the way a monitor traces a signal. anime's drawable-SVG helper does
 * the drawing; an IntersectionObserver starts it, like the page's other reveals (anime's own
 * scroll observer doesn't see Lenis smooth scrolling). Lives in the lazy Landing chunk, so the
 * main app never loads anime.js. With reduced motion the path is simply shown.
 */
export function useTraceDraw<T extends SVGGeometryElement>() {
  const pathRef = useRef<T>(null);
  useEffect(() => {
    const path = pathRef.current;
    if (!path || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const anim = animate(createDrawable(path), {
      draw: ['0 0', '0 1'],
      duration: 1600,
      ease: 'inOutQuad',
      autoplay: false,
    });
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        anim.play();
        io.disconnect();
      },
      { threshold: 0.35 },
    );
    io.observe(path.closest('section') ?? path);
    return () => {
      io.disconnect();
      anim.revert();
    };
  }, []);
  return pathRef;
}
