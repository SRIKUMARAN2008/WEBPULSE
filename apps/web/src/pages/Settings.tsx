import { policyFor, NETWORK_MODES } from '@webpulse/core';
import { useEffect, useState } from 'react';
import { Card, fmtMs, fmtPct } from '../components/ui';
import { openWebPulseDb } from '../lib/db';
import { getSimInfo } from '../lib/sim';
import {
  DEFAULT_SETTINGS,
  resetSettings,
  updateSettings,
  useSettings,
  type Settings as S,
} from '../lib/settings';
import { logEvent, useApp } from '../stores/app';

function NumberField(props: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="flex justify-between gap-2">
        <span>{props.label}</span>
        <span className="num text-accent">{props.format(props.value)}</span>
      </span>
      <input
        type="range"
        className="mt-1 w-full border-0 bg-transparent p-0 accent-[var(--color-accent)]"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <span className="text-xs text-faint">{props.hint}</span>
    </label>
  );
}

async function exportData(): Promise<void> {
  const db = await openWebPulseDb();
  const state = useApp.getState();
  const data = {
    exportedAt: new Date().toISOString(),
    // The workspace token is deliberately left out: the export is safe to share.
    tasks: await db.getAll('tasks'),
    notes: await db.getAll('notes'),
    ops: await db.getAll('ops'),
    events: state.events,
    history: state.history,
    settings: useSettings.getState(),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `webpulse-export-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  logEvent('info', 'Exported local data (without the workspace token)');
}

async function clearLocalData(unsettled: number): Promise<void> {
  const warning =
    unsettled > 0
      ? `${unsettled} change(s) have not reached the server yet and will be lost. `
      : '';
  if (
    !window.confirm(
      `${warning}Delete all WebPulse data on this device and start a new workspace? This cannot be undone.`,
    )
  )
    return;
  const db = await openWebPulseDb();
  const tx = db.transaction(['tasks', 'notes', 'ops', 'meta'], 'readwrite');
  await Promise.all([
    tx.objectStore('tasks').clear(),
    tx.objectStore('notes').clear(),
    tx.objectStore('ops').clear(),
    tx.objectStore('meta').clear(),
    tx.done,
  ]);
  try {
    localStorage.removeItem('webpulse.simSession');
  } catch {
    // Storage blocked: nothing persisted to remove.
  }
  window.location.reload();
}

export default function Settings() {
  const s = useSettings();
  const unsettled = useApp((st) => st.sync.unsettled);
  const [simEnabled, setSimEnabled] = useState<boolean | null>(null);
  const set = (patch: Partial<S>) => updateSettings(patch);
  const changed = (Object.keys(DEFAULT_SETTINGS) as (keyof S)[]).some(
    (k) => s[k] !== DEFAULT_SETTINGS[k],
  );

  useEffect(() => {
    getSimInfo().then(
      (i) => setSimEnabled(i.enabled),
      () => setSimEnabled(null),
    );
  }, []);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Adaptation">
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={s.adaptationEnabled}
            onChange={(e) => set({ adaptationEnabled: e.target.checked })}
          />
          <span>
            <span className="font-medium">Adapt to network conditions</span>
            <span className="block text-xs text-muted">
              Turn off to compare: WebPulse keeps measuring and forecasting, but behaves like a
              conventional app (full media, server search, sync every 3 s, no prefetch). Local
              saving and the queue stay on so no data is put at risk.
            </span>
          </span>
        </label>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-2 font-medium">Mode</th>
                <th className="py-1 pr-2 font-medium">Sync</th>
                <th className="py-1 pr-2 font-medium">Media</th>
                <th className="py-1 pr-2 font-medium">Cache</th>
                <th className="py-1 pr-2 font-medium">Compute</th>
                <th className="py-1 font-medium">Probe</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {NETWORK_MODES.map((m) => {
                const p = policyFor(m, null);
                return (
                  <tr key={m}>
                    <td className="py-1 pr-2">{m}</td>
                    <td className="num py-1 pr-2">
                      {p.syncPaused
                        ? 'paused'
                        : `${p.syncIntervalMs / 1000}s ×${p.syncBatchSize}${p.compressPayloads ? ' gz' : ''}`}
                    </td>
                    <td className="py-1 pr-2">{p.mediaQuality}</td>
                    <td className="py-1 pr-2">
                      {p.cacheStrategy === 'cache-first' ? 'cache-first' : 'SWR'}
                    </td>
                    <td className="py-1 pr-2">{p.computeLocation}</td>
                    <td className="num py-1">{p.probeIntervalMs / 1000}s</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Prediction & thresholds"
        aside={
          changed ? (
            <button className="btn btn-sm" onClick={resetSettings}>
              Reset to defaults
            </button>
          ) : null
        }
      >
        <div className="space-y-4">
          <NumberField
            label="Forecast horizon"
            hint="How far ahead the risk score looks."
            value={s.horizonS}
            min={5}
            max={30}
            step={1}
            format={(v) => `${v} s`}
            onChange={(v) => set({ horizonS: v })}
          />
          <NumberField
            label="Degraded latency"
            hint="Median latency at which the network counts as degraded."
            value={s.degradedLatencyMs}
            min={200}
            max={3000}
            step={50}
            format={fmtMs}
            onChange={(v) => set({ degradedLatencyMs: v })}
          />
          <NumberField
            label="Critical latency"
            hint="Median latency that switches to offline-first."
            value={s.criticalLatencyMs}
            min={500}
            max={8000}
            step={100}
            format={fmtMs}
            onChange={(v) => set({ criticalLatencyMs: v })}
          />
          <NumberField
            label="Risk to adapt (degraded)"
            hint="Confident forecast risk that adapts before latency actually crosses the threshold."
            value={s.degradedRisk}
            min={0.3}
            max={0.95}
            step={0.05}
            format={fmtPct}
            onChange={(v) => set({ degradedRisk: v })}
          />
          <NumberField
            label="Risk to go offline-first (critical)"
            hint="Forecast risk that switches to offline-first ahead of an outage."
            value={s.criticalRisk}
            min={0.5}
            max={0.99}
            step={0.01}
            format={fmtPct}
            onChange={(v) => set({ criticalRisk: v })}
          />
          <NumberField
            label="Prefetch at risk"
            hint="Risk at which caches are warmed even while healthy."
            value={s.prefetchRisk}
            min={0.1}
            max={0.9}
            step={0.05}
            format={fmtPct}
            onChange={(v) => set({ prefetchRisk: v })}
          />
          <NumberField
            label="Minimum confidence"
            hint="Forecasts below this confidence never change the mode."
            value={s.minConfidence}
            min={0}
            max={0.9}
            step={0.05}
            format={fmtPct}
            onChange={(v) => set({ minConfidence: v })}
          />
        </div>
        <p className="mt-3 text-xs text-faint">
          Saved on this device. Changes apply within a second.
        </p>
      </Card>

      <Card title="Simulation">
        <p className="text-sm">
          Server fault injection:{' '}
          <span className={simEnabled ? 'text-mode-healthy' : 'text-muted'}>
            {simEnabled === null
              ? 'unknown (server unreachable)'
              : simEnabled
                ? 'enabled'
                : 'disabled'}
          </span>
        </p>
        <p className="mt-1 text-xs text-muted">
          Controlled by SIMULATION_ENABLED on the server. Simulated samples are labelled SIMULATED
          everywhere they appear.
        </p>
      </Card>

      <Card title="Data on this device">
        <div className="flex flex-wrap gap-2">
          <button
            className="btn"
            onClick={() =>
              exportData().catch((e: unknown) => logEvent('warning', `Export failed: ${String(e)}`))
            }
          >
            Export JSON
          </button>
          <button
            className="btn border-mode-critical/60 text-mode-critical"
            onClick={() =>
              clearLocalData(unsettled).catch((e: unknown) =>
                logEvent('warning', `Clear failed: ${String(e)}`),
              )
            }
          >
            Clear local data…
          </button>
        </div>
        <p className="mt-2 text-xs text-muted">
          The export contains tasks, notes, the sync queue, events and measurements, but not the
          workspace token. Clearing starts a fresh workspace; data already on the server stays
          there.
        </p>
      </Card>
    </div>
  );
}
