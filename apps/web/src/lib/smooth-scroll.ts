import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { useEffect } from 'react';
import { introDone } from '@/components/IntroGate';

/*
 * Lenis smooth scrolling, driven by GSAP's ticker so ScrollTrigger and Lenis read the same
 * scroll position on the same frame. Lenis still moves the real window scroll, so `motion`'s
 * useScroll (the hero tilt) keeps working unchanged.
 *
 * Imported only by lazily loaded pages, so neither library lands in the main bundle.
 */

gsap.registerPlugin(ScrollTrigger);

/** Smooth-scrolls the window while the calling component is mounted. */
export function useSmoothScroll() {
  useEffect(() => {
    // Reduced motion keeps native scrolling; automated browsers (the e2e suite) do too.
    if (navigator.webdriver || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let lenis: Lenis | undefined;
    let cancelled = false;
    const tick = (time: number) => lenis?.raf(time * 1000);

    // The intro locks the page while it is up; start once it has handed over.
    void introDone.then(() => {
      if (cancelled) return;
      // In-page links glide too, stopping clear of the sticky header.
      lenis = new Lenis({ lerp: 0.1, wheelMultiplier: 1, anchors: { offset: -80 } });
      lenis.on('scroll', ScrollTrigger.update);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);
    });

    return () => {
      cancelled = true;
      gsap.ticker.remove(tick);
      gsap.ticker.lagSmoothing(500, 33);
      lenis?.destroy();
    };
  }, []);
}
