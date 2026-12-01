import { Play, Volume2, VolumeX } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LoaderSpinner } from '@/components/ui/loaders-spinner';
import {
  canAutoplay,
  INTRO_BEATS_S,
  INTRO_IMPACT_S,
  playIntro,
  chooseSound,
  setMuted,
  stopIntro,
  unlockAudio,
  useSound,
} from '@/lib/sound';

/*
 * The intro that plays on every page load (each refresh): a loading screen with a spinner while
 * the app boots, then a ~5 s heartbeat → logo reveal scored by the synthesized intro theme.
 * Sound is opt-in: on the first visit the loader ends on an "Enter" button (silent) with an
 * "Enter with sound" option, and the choice is remembered. Later visits play straight through,
 * with sound only if it was chosen (and the browser allows it; otherwise the gate asks again).
 * Skippable at any time with the button or Escape.
 */

type Phase = 'boot' | 'gate' | 'play' | 'done';

const BOOT_MIN_MS = 1400;
const TAGLINE_S = 3.6;
const END_S = 5.4;
const BOOT_LINES = [
  'Measuring latency…',
  'Warming up the predictor…',
  'Priming the offline cache…',
];

/** Automated browsers (the e2e suite) and `?nointro` skip straight to the app. */
function skipIntro(): boolean {
  if (typeof window === 'undefined') return true;
  return navigator.webdriver || new URLSearchParams(location.search).has('nointro');
}

function waitForLoad(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((r) => window.addEventListener('load', () => r(), { once: true }));
}

/* ------------------------------------------------------------ ECG trace */

const W = 600;
const BASE = 64;
const beatX = (s: number) => 30 + (s / INTRO_IMPACT_S) * (W - 80);

/** A flat line with a QRS spike at each heartbeat of the intro theme, ending in the big one. */
function tracePath(): string {
  let d = `M0 ${BASE}`;
  for (const b of INTRO_BEATS_S) {
    const x = beatX(b);
    d += ` L${x - 8} ${BASE} L${x - 3} ${BASE - 6} L${x} ${BASE + 6} L${x + 6} ${BASE - 40} L${x + 12} ${BASE + 22} L${x + 17} ${BASE} `;
  }
  const x = beatX(INTRO_IMPACT_S) - 10;
  d += ` L${x - 8} ${BASE} L${x} ${BASE + 8} L${x + 9} ${BASE - 58} L${x + 18} ${BASE + 34} L${x + 26} ${BASE} L${W} ${BASE}`;
  return d;
}

const TRACE = tracePath();

/* ---------------------------------------------------------------- intro */

export function Intro() {
  const [phase, setPhase] = useState<Phase>(() => (skipIntro() ? 'done' : 'boot'));
  const [stage, setStage] = useState(0); // 0 drawing, 1 logo, 2 tagline
  const [line, setLine] = useState(0);
  const muted = useSound((s) => s.muted);
  const timers = useRef<number[]>([]);

  const finish = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setPhase('done');
  }, []);

  const start = useCallback((withSound: boolean) => {
    if (withSound) playIntro();
    setStage(0);
    setPhase('play');
    const at = (s: number, fn: () => void) => timers.current.push(window.setTimeout(fn, s * 1000));
    at(INTRO_IMPACT_S, () => setStage(1));
    at(TAGLINE_S, () => setStage(2));
    at(END_S, () => setPhase('done'));
  }, []);

  // Boot: spinner until the page has loaded (and at least BOOT_MIN_MS), then play or ask.
  useEffect(() => {
    if (phase !== 'boot') return;
    let cancelled = false;
    const cycle = window.setInterval(() => setLine((l) => (l + 1) % BOOT_LINES.length), 600);
    const fonts = document.fonts?.ready ?? Promise.resolve();
    void Promise.all([new Promise((r) => setTimeout(r, BOOT_MIN_MS)), waitForLoad(), fonts]).then(
      () => {
        if (cancelled) return;
        const { muted, chosen } = useSound.getState();
        // First visit: sound is opt-in, so the visitor chooses at the gate.
        if (!chosen) setPhase('gate');
        else if (muted) start(false);
        else if (canAutoplay()) start(true);
        else setPhase('gate');
      },
    );
    return () => {
      cancelled = true;
      clearInterval(cycle);
    };
  }, [phase, start]);

  // Escape skips; the page under the intro doesn't scroll while it is up.
  useEffect(() => {
    if (phase === 'done') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      stopIntro();
      finish();
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [phase, finish]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const enter = async (withSound: boolean) => {
    chooseSound(withSound);
    const ok = withSound ? await unlockAudio() : false;
    start(ok);
  };

  return (
    <AnimatePresence>
      {phase !== 'done' && (
        <motion.div
          key="intro"
          data-sfx="off"
          role="dialog"
          aria-modal="true"
          aria-label="WebPulse intro"
          className="fixed inset-0 z-[100] grid place-items-center overflow-hidden bg-bg px-4"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.04, filter: 'blur(10px)' }}
          transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="pointer-events-none absolute inset-0 bg-dots opacity-60" aria-hidden />

          <AnimatePresence mode="wait">
            {phase === 'boot' && (
              <motion.div
                key="boot"
                className="flex flex-col items-center gap-5 text-center"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.35 }}
              >
                <div className="relative grid place-items-center">
                  <LoaderSpinner size={64} borderWidth={3} duration={0.9} className="text-accent" />
                  <img src="/icon.svg" alt="" className="absolute h-8 w-8" />
                </div>
                <div>
                  <p className="display text-xl font-semibold">WebPulse</p>
                  <p className="mt-1 font-mono text-xs text-faint" aria-live="polite">
                    {BOOT_LINES[line]}
                  </p>
                </div>
              </motion.div>
            )}

            {phase === 'gate' && (
              <motion.div
                key="gate"
                className="flex flex-col items-center gap-6 text-center"
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.04 }}
                transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              >
                <img src="/icon.svg" alt="" className="h-16 w-16" />
                <div>
                  <p className="eyebrow">Signal acquired</p>
                  <h1 className="display mt-2 text-3xl font-semibold sm:text-4xl">
                    WebPulse is ready.
                  </h1>
                </div>
                <button
                  className="btn btn-primary h-12 gap-2.5 px-6 text-base"
                  onClick={() => void enter(false)}
                  autoFocus
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden />
                  Enter WebPulse
                </button>
                <button
                  className="text-sm text-faint underline-offset-4 hover:text-muted hover:underline"
                  onClick={() => void enter(true)}
                >
                  Enter with sound
                </button>
              </motion.div>
            )}

            {phase === 'play' && (
              <MotionConfig reducedMotion="user">
                <motion.div
                  key="play"
                  className="relative flex w-full max-w-3xl flex-col items-center text-center"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.3 }}
                >
                  {/* Bloom on the hit. */}
                  <motion.div
                    aria-hidden
                    className="pointer-events-none absolute left-1/2 top-1/2 h-[520px] w-[520px] -translate-x-1/2 -translate-y-1/2 rounded-full"
                    style={{
                      background:
                        'radial-gradient(circle, color-mix(in oklab, var(--color-accent) 40%, transparent), transparent 65%)',
                    }}
                    initial={{ opacity: 0, scale: 0.4 }}
                    animate={stage >= 1 ? { opacity: [0, 0.9, 0.35], scale: [0.4, 1.2, 1] } : {}}
                    transition={{ duration: 1.2, ease: 'easeOut' }}
                  />

                  <motion.svg
                    viewBox={`0 0 ${W} 110`}
                    className="relative w-full max-w-2xl"
                    style={{ filter: 'drop-shadow(0 0 6px var(--color-accent))' }}
                    animate={stage >= 1 ? { opacity: 0.3, y: -24, scale: 0.9 } : { opacity: 1 }}
                    transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
                    aria-hidden
                  >
                    <defs>
                      <linearGradient id="intro-line" x1="0" x2="1" y1="0" y2="0">
                        <stop offset="0" stopColor="var(--color-mode-healthy)" />
                        <stop offset="0.55" stopColor="var(--color-mode-stable)" />
                        <stop offset="1" stopColor="var(--color-accent)" />
                      </linearGradient>
                    </defs>
                    <motion.path
                      d={TRACE}
                      fill="none"
                      stroke="url(#intro-line)"
                      strokeWidth={3}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      initial={{ pathLength: 0 }}
                      animate={{ pathLength: 1 }}
                      transition={{ duration: INTRO_IMPACT_S, ease: 'linear' }}
                    />
                  </motion.svg>

                  <div className="relative -mt-6 min-h-36">
                    <AnimatePresence>
                      {stage >= 1 && (
                        <motion.h1
                          className="display text-6xl font-semibold tracking-tight sm:text-8xl"
                          initial="hidden"
                          animate="shown"
                          variants={{ shown: { transition: { staggerChildren: 0.045 } } }}
                          aria-label="WebPulse"
                        >
                          {'WebPulse'.split('').map((ch, i) => (
                            <motion.span
                              key={i}
                              className="inline-block"
                              aria-hidden
                              variants={{
                                hidden: { opacity: 0, y: 24, filter: 'blur(12px)' },
                                shown: {
                                  opacity: 1,
                                  y: 0,
                                  filter: 'blur(0px)',
                                  transition: { duration: 0.6, ease: [0.16, 1, 0.3, 1] },
                                },
                              }}
                            >
                              {ch}
                            </motion.span>
                          ))}
                        </motion.h1>
                      )}
                    </AnimatePresence>
                    <AnimatePresence>
                      {stage >= 2 && (
                        <motion.div
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
                        >
                          <p className="mt-4 text-lg text-muted sm:text-xl">
                            Adapts before the network fails.
                          </p>
                          <p className="eyebrow mt-3">Predictive · network-aware · offline-first</p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.div>
              </MotionConfig>
            )}
          </AnimatePresence>

          {phase === 'play' && (
            <div className="absolute inset-x-4 bottom-4 flex items-center justify-between sm:inset-x-6 sm:bottom-6">
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => setMuted(!muted)}
                aria-pressed={!muted}
                aria-label={muted ? 'Turn sound on' : 'Mute sound'}
              >
                {muted ? (
                  <VolumeX className="h-4 w-4" aria-hidden />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden />
                )}
              </button>
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  stopIntro();
                  finish();
                }}
              >
                Skip intro <kbd className="kbd ml-1 hidden sm:inline">Esc</kbd>
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
