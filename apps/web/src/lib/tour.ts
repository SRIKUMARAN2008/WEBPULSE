import { create } from 'zustand';
import { useApp } from '../stores/app';

/**
 * The guided demo: five steps that show the whole loop (measure → predict → adapt → recover).
 * Each step completes itself from what the app observes, so the checklist never asks the user to
 * tick anything; it only points at what to try next.
 */
export type TourStep = 'task' | 'simulate' | 'forecast' | 'offlineEdit' | 'recovered';

export const TOUR_STEPS: TourStep[] = ['task', 'simulate', 'forecast', 'offlineEdit', 'recovered'];

interface TourState {
  done: Partial<Record<TourStep, number>>;
  dismissed: boolean;
}

const KEY = 'webpulse.tour';

function load(): TourState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { done: {}, dismissed: false, ...(JSON.parse(raw) as Partial<TourState>) };
  } catch {
    // Blocked storage: the tour still works for this session.
  }
  return { done: {}, dismissed: false };
}

export const useTour = create<TourState>(() => load());

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(useTour.getState()));
  } catch {
    // Not persisted; fine.
  }
}

function complete(step: TourStep): void {
  if (useTour.getState().done[step]) return;
  useTour.setState((s) => ({ done: { ...s.done, [step]: Date.now() } }));
  save();
}

export function dismissTour(dismissed = true): void {
  useTour.setState({ dismissed });
  save();
}

export function resetTour(): void {
  useTour.setState({ done: {}, dismissed: false });
  save();
}

const BAD = new Set(['DEGRADED', 'CRITICAL', 'OFFLINE']);
const CUT_OFF = new Set(['CRITICAL', 'OFFLINE']);

let started = false;

/** Watches the app state and completes steps as they happen. */
export function startTour(): void {
  if (started) return;
  started = true;
  useApp.subscribe((s, prev) => {
    const tour = useTour.getState().done;
    if (!tour.task && s.tasks.length > 0 && s.tasks.length > prev.tasks.length) complete('task');
    if (!tour.simulate && s.simSessionId && !prev.simSessionId) complete('simulate');

    const mode = s.evaluation?.mode;
    const simulated = s.simSessionId !== null || s.lastSample?.simulated;
    if (!tour.forecast && mode && BAD.has(mode) && (simulated || !s.browserOnline))
      complete('forecast');

    // An edit made while the network is cut off: the queue grows during CRITICAL/OFFLINE.
    if (!tour.offlineEdit && mode && CUT_OFF.has(mode) && s.sync.unsettled > prev.sync.unsettled)
      complete('offlineEdit');

    if (tour.offlineEdit && !tour.recovered && s.sync.unsettled === 0 && mode && !CUT_OFF.has(mode))
      complete('recovered');
  });
}
