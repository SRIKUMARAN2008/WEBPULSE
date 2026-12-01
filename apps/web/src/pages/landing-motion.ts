import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SplitText } from 'gsap/SplitText';
import { useLayoutEffect, type RefObject } from 'react';
import { introDone } from '@/components/IntroGate';

/*
 * GSAP choreography for the landing page. Elements opt in with data attributes:
 *
 *   data-split        heading whose words rise in once the intro has gone
 *   data-hero-rise    hero lines that follow the heading, in order
 *   data-rise         rises and fades in the first time it scrolls into view (batched)
 *   data-stagger      its children rise in one after another when it scrolls into view
 *   data-draw         a line that draws left to right with its data-stagger siblings
 *   data-progress     bar that tracks how far down the page the reader is
 *
 * Everything starts in its final, visible state in the markup; GSAP hides it in a layout effect,
 * before the first paint. With reduced motion nothing moves and everything is simply shown.
 */

gsap.registerPlugin(ScrollTrigger, SplitText);

const EASE = 'expo.out';

export function useLandingMotion(root: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const q = gsap.utils.selector(el);
    const mm = gsap.matchMedia();

    // The reading-progress bar is position feedback, not decoration: it runs in both modes.
    mm.add(
      '(prefers-reduced-motion: no-preference), (prefers-reduced-motion: reduce)',
      () => {
        gsap.fromTo(
          q('[data-progress]'),
          { scaleX: 0 },
          {
            scaleX: 1,
            ease: 'none',
            scrollTrigger: { start: 0, end: 'max', scrub: true },
          },
        );
      },
      el,
    );

    mm.add(
      '(prefers-reduced-motion: no-preference)',
      (ctx) => {
        let cancelled = false;

        // Hero: words of the headline, then the lines under it.
        const heading = q('[data-split]');
        // Screen readers get the heading as one label. innerText (not SplitText's own label)
        // keeps the space where a block-level line break separates two words.
        const labels = heading.map((h) => [h, h.innerText.replace(/\s+/g, ' ').trim()] as const);
        const split = heading.length
          ? new SplitText(heading, { type: 'words', wordsClass: 'split-word', aria: 'hidden' })
          : undefined;
        for (const [h, label] of labels) h.setAttribute('aria-label', label);
        const words = split?.words ?? [];
        const heroLines = q('[data-hero-rise]');
        gsap.set(words, {
          yPercent: 70,
          opacity: 0,
          rotateX: -40,
          transformPerspective: 600,
          transformOrigin: '50% 100%',
        });
        gsap.set(heroLines, { y: 18, opacity: 0 });
        void introDone.then(() => {
          if (cancelled) return;
          ctx.add(() => {
            gsap
              .timeline({ defaults: { ease: EASE } })
              .to(words, { yPercent: 0, opacity: 1, rotateX: 0, duration: 1.1, stagger: 0.045 })
              .to(heroLines, { y: 0, opacity: 1, duration: 0.9, stagger: 0.1 }, '-=0.75');
          });
        });

        // Scroll-in blocks, batched so neighbours that enter together stagger together.
        const rises = q('[data-rise]');
        gsap.set(rises, { y: 28, opacity: 0 });
        ScrollTrigger.batch(rises, {
          start: 'top 85%',
          once: true,
          onEnter: (batch) =>
            gsap.to(batch, { y: 0, opacity: 1, duration: 0.9, ease: EASE, stagger: 0.1 }),
        });

        // Lists and table bodies: their items in sequence, lines drawing alongside.
        for (const group of q('[data-stagger]')) {
          const items = Array.from(group.children);
          const lines = group.querySelectorAll('[data-draw]');
          gsap.set(items, { y: 24, opacity: 0 });
          gsap.set(lines, { scaleX: 0 });
          gsap
            .timeline({
              defaults: { ease: EASE },
              scrollTrigger: { trigger: group, start: 'top 82%', once: true },
            })
            .to(items, { y: 0, opacity: 1, duration: 0.8, stagger: 0.09 })
            .to(lines, { scaleX: 1, duration: 1.2, stagger: 0.09 }, 0.15);
        }

        return () => {
          cancelled = true;
          split?.revert();
          for (const [h] of labels) h.removeAttribute('aria-label');
        };
      },
      el,
    );

    return () => mm.revert();
  }, [root]);
}
