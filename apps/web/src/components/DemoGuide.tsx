import { ArrowRight, Check, X } from 'lucide-react';
import { Link } from 'react-router';
import { dismissTour, resetTour, TOUR_STEPS, useTour, type TourStep } from '../lib/tour';

const COPY: Record<TourStep, { title: string; hint: string; to: string; cta: string }> = {
  task: {
    title: 'Add a task',
    hint: 'It saves on this device first, then syncs.',
    to: '/workspace',
    cta: 'Open Workspace',
  },
  simulate: {
    title: 'Simulate this tab',
    hint: 'The server injects faults into this tab only.',
    to: '/sim',
    cta: 'Open Sim Lab',
  },
  forecast: {
    title: 'Watch it predict',
    hint: 'Run degrading-network: the mode changes before the outage.',
    to: '/sim',
    cta: 'Run a scenario',
  },
  offlineEdit: {
    title: 'Edit during the outage',
    hint: 'Add or change tasks while the network is down.',
    to: '/workspace',
    cta: 'Open Workspace',
  },
  recovered: {
    title: 'See it recover',
    hint: 'Queued edits sync once the network returns. Nothing lost.',
    to: '/sync',
    cta: 'Open Sync Center',
  },
};

/** A five-step guided demo on the Overview. Steps tick themselves as the app observes them. */
export function DemoGuide() {
  const done = useTour((s) => s.done);
  const dismissed = useTour((s) => s.dismissed);
  if (dismissed) return null;
  const count = TOUR_STEPS.filter((s) => done[s]).length;
  const next = TOUR_STEPS.find((s) => !done[s]);
  const finished = !next;

  return (
    <section
      aria-label="Guided demo"
      className="card animate-rise mb-4 overflow-hidden p-0"
      style={{ animationDelay: '60ms' }}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-3">
        <h2 className="card-title">Three-minute demo</h2>
        <span className="num text-xs text-muted">
          {count} of {TOUR_STEPS.length} done
        </span>
        <div
          className="h-1 min-w-16 flex-1 overflow-hidden rounded-full bg-line sm:max-w-48"
          role="progressbar"
          aria-label="Demo progress"
          aria-valuemin={0}
          aria-valuemax={TOUR_STEPS.length}
          aria-valuenow={count}
        >
          <div
            className="h-full rounded-full bg-[var(--mode)] transition-[width] duration-700 ease-out"
            style={{ width: `${(count / TOUR_STEPS.length) * 100}%` }}
          />
        </div>
        <div className="ml-auto flex items-center gap-1">
          {count > 0 && (
            <button className="btn btn-ghost btn-sm text-faint" onClick={resetTour}>
              Restart
            </button>
          )}
          <button
            className="btn btn-ghost btn-sm text-faint"
            onClick={() => dismissTour()}
            aria-label="Hide the demo guide"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </div>
      {finished ? (
        <p className="px-5 py-4 text-sm text-muted">
          <span className="text-mode-healthy">All five steps done.</span> WebPulse forecast the
          outage, kept your edits through it and synced them back without loss. The{' '}
          <Link
            to="/benchmark"
            className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-accent"
          >
            benchmark
          </Link>{' '}
          measures the same thing against a reactive app.
        </p>
      ) : (
        <ol className="grid sm:grid-cols-5">
          {TOUR_STEPS.map((step, i) => {
            const c = COPY[step];
            const isDone = Boolean(done[step]);
            const isNext = step === next;
            return (
              <li
                key={step}
                className={`relative flex gap-3 border-line px-5 py-4 max-sm:border-t max-sm:first:border-t-0 sm:flex-col sm:gap-2.5 sm:border-l sm:first:border-l-0 ${
                  isNext ? 'bg-white/[0.025]' : ''
                }`}
                aria-current={isNext ? 'step' : undefined}
              >
                <span
                  className={`num grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[11px] transition-colors ${
                    isDone
                      ? 'border-mode-healthy/50 bg-mode-healthy/15 text-mode-healthy'
                      : isNext
                        ? 'border-[var(--mode)] text-ink'
                        : 'border-line-strong text-faint'
                  }`}
                  aria-hidden
                >
                  {isDone ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : i + 1}
                </span>
                <div className="min-w-0">
                  <p className={`text-sm font-medium ${isDone ? 'text-muted' : 'text-ink'}`}>
                    {c.title}
                    {isDone && <span className="sr-only"> (done)</span>}
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-faint">{c.hint}</p>
                  {isNext && (
                    <Link
                      to={c.to}
                      className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline hover:underline-offset-4"
                    >
                      {c.cta}
                      <ArrowRight className="h-3 w-3" aria-hidden />
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
