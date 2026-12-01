import type { Scenario, SimProfile } from '@webpulse/core';
import { useApp } from '../stores/app';
import { setSimSession, transport } from './context';
import { RequestError } from './transport';

export interface SimInfo {
  enabled: boolean;
  presets: Record<string, SimProfile>;
  scenarios: Scenario[];
}

export interface SimView {
  id: string;
  seed: number;
  presetName: string | null;
  profile: SimProfile;
  scenario: {
    name: string;
    phaseName: string;
    phaseIndex: number;
    phaseProgress: number;
    elapsedMs: number;
    durationMs: number;
    done: boolean;
  } | null;
  stats: {
    requests: number;
    delayed: number;
    totalDelayMs: number;
    failures: number;
    timeouts: number;
    disconnects: number;
  };
}

/** Control calls are never simulated, measured or gated: the lab must work in any network state. */
const control = {
  simulate: false,
  record: false,
  auth: false,
  priority: 'critical',
  essential: true,
} as const;

export const getSimInfo = () => transport.json<SimInfo>('/api/sim', control);

export async function startSimSession(seed?: number): Promise<SimView> {
  const view = await transport.json<SimView>('/api/sim/sessions', {
    ...control,
    method: 'POST',
    body: seed === undefined ? {} : { seed },
  });
  setSimSession(view.id);
  return view;
}

export async function stopSimSession(): Promise<void> {
  const id = useApp.getState().simSessionId;
  setSimSession(null);
  if (!id) return;
  try {
    await transport.json(`/api/sim/sessions/${id}`, { ...control, method: 'DELETE' });
  } catch (err) {
    if (!(err instanceof RequestError)) throw err; // already gone server-side: nothing to do
  }
}

/** Fetches the session; clears it locally if the server no longer knows it (e.g. restart). */
export async function getSimView(): Promise<SimView | null> {
  const id = useApp.getState().simSessionId;
  if (!id) return null;
  try {
    return await transport.json<SimView>(`/api/sim/sessions/${id}`, control);
  } catch (err) {
    if (err instanceof RequestError && err.status === 404) {
      setSimSession(null);
      return null;
    }
    throw err;
  }
}

const sessionPath = (suffix: string) => {
  const id = useApp.getState().simSessionId;
  if (!id) throw new Error('no simulation session');
  return `/api/sim/sessions/${id}${suffix}`;
};

export const applyPreset = (preset: string) =>
  transport.json<SimView>(sessionPath('/profile'), { ...control, method: 'PUT', body: { preset } });

export const applyProfile = (profile: SimProfile) =>
  transport.json<SimView>(sessionPath('/profile'), {
    ...control,
    method: 'PUT',
    body: { profile },
  });

export const runScenario = (name: string, seed?: number) =>
  transport.json<SimView>(sessionPath('/scenario'), {
    ...control,
    method: 'POST',
    body: seed === undefined ? { name } : { name, seed },
  });

export const resetSim = () =>
  transport.json<SimView>(sessionPath('/reset'), { ...control, method: 'POST' });
