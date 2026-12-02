import { lazy, Suspense, useState } from 'react';
import { LoaderSpinner } from '@/components/ui/loaders-spinner';

/*
 * The eager part of the intro. The animated intro (and the motion library it needs) is a lazy
 * chunk, so it stays out of the main bundle and downloads alongside the app instead of in front
 * of it. Until it arrives, a static copy of its boot screen covers the page; the intro then takes
 * over that same screen without fading it in again.
 */

export const BOOT_LINES = [
  'Measuring latency…',
  'Warming up the predictor…',
  'Priming the offline cache…',
];

/** Classes of the full-screen overlay, shared with the intro so the hand-over is seamless. */
export const OVERLAY_CLASS =
  'fixed inset-0 z-[100] grid place-items-center overflow-hidden bg-bg px-4';

/** Set once the intro has played in this tab, so reloads (e.g. the offline demo) skip it. */
const SEEN_KEY = 'webpulse.introSeen';

function seenThisSession(): boolean {
  try {
    return sessionStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false; // storage blocked: play it, as before
  }
}

/**
 * The intro plays once per tab session. Reloads, automated browsers (the e2e suite) and
 * `?nointro` skip straight to the app; `?intro` replays it.
 */
export function skipIntro(): boolean {
  if (typeof window === 'undefined') return true;
  const params = new URLSearchParams(location.search);
  if (params.has('intro')) return false;
  return navigator.webdriver || params.has('nointro') || seenThisSession();
}

let resolveIntroDone: () => void = () => {};
/**
 * Settles once the intro has handed the page over (at once when it is skipped), so entrance
 * animations and smooth scrolling don't start underneath the overlay.
 */
export const introDone = new Promise<void>((resolve) => {
  resolveIntroDone = resolve;
});
export function markIntroDone() {
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // storage blocked: the intro just plays again next time
  }
  resolveIntroDone();
}
if (skipIntro()) markIntroDone();

/** Spinner, logo and status line of the boot screen. */
export function BootContent({ line }: { line: number }) {
  return (
    <>
      <div className="relative grid place-items-center">
        <LoaderSpinner size={64} borderWidth={3} duration={0.9} className="text-accent" />
        <img src="/icon.svg" alt="" className="absolute h-8 w-8" />
      </div>
      <div>
        <p className="display text-xl font-medium">WebPulse</p>
        <p className="mt-1 font-mono text-xs text-faint" aria-live="polite">
          {BOOT_LINES[line]}
        </p>
      </div>
    </>
  );
}

const Intro = lazy(() => import('./Intro'));

function StaticBoot() {
  return (
    <div
      data-sfx="off"
      role="dialog"
      aria-modal="true"
      aria-label="WebPulse intro"
      aria-busy="true"
      className={OVERLAY_CLASS}
    >
      <div className="pointer-events-none absolute inset-0 bg-dots opacity-60" aria-hidden />
      <div className="flex flex-col items-center gap-5 text-center">
        <BootContent line={0} />
      </div>
    </div>
  );
}

export function IntroGate() {
  const [skip] = useState(skipIntro);
  if (skip) return null;
  return (
    <Suspense fallback={<StaticBoot />}>
      <Intro />
    </Suspense>
  );
}
