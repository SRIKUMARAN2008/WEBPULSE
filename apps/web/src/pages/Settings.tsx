import { NETWORK_MODES, policyFor } from '@webpulse/core';
import {
  Brain,
  Download,
  FlaskConical,
  HardDrive,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Card, fmtMs, fmtPct, MODE_STYLE, PageHeader } from '../components/ui';
import { resetForecastModel } from '../lib/context';
import { openWebPulseDb } from '../lib/db';
import { getSimInfo } from '../lib/sim';
import { resetTour, useTour } from '../lib/tour';
import {
  DEFAULT_SETTINGS,
  resetSettings,
  updateSettings,
  useSettings,
  type Settings as S,
} from '../lib/settings';
import { reportError, toast } from '../components/toast';
import { logEvent, useApp } from '../stores/app';

function NumberField(props: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  isDefault: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block rounded-xl border border-line bg-bg/40 p-3.5 text-sm transition-colors hover:border-line-strong">
      <span className="flex items-baseline justify-between gap-2">
        <span className="font-medium">{props.label}</span>
        <span className="flex items-center gap-2">
          {!props.isDefault && (
            <span className="chip border-accent/40 bg-accent/10 text-accent">changed</span>
          )}
          <span className="num text-accent">{props.format(props.value)}</span>
        </span>
      </span>
      <input
        type="range"
        className="mt-3"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <span className="mt-1 block text-xs text-faint">{props.hint}</span>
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
  toast('Export downloaded', { body: 'Tasks, notes, queue and measurements; no token.' });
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

const FIELDS: {
  key: keyof S;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}[] = [
  {
    key: 'horizonS',
    label: 'Forecast horizon',
    hint: 'How far ahead the risk score looks.',
    min: 5,
    max: 30,
    step: 1,
    format: (v) => `${v} s`,
  },
  {
    key: 'degradedLatencyMs',
    label: 'Degraded latency',
    hint: 'Median latency at which the network counts as degraded.',
    min: 200,
    max: 3000,
    step: 50,
    format: fmtMs,
  },
  {
    key: 'criticalLatencyMs',
    label: 'Critical latency',
    hint: 'Median latency that switches to offline-first.',
    min: 500,
    max: 8000,
    step: 100,
    format: fmtMs,
  },
  {
    key: 'degradedRisk',
    label: 'Risk to adapt (degraded)',
    hint: 'Confident forecast risk that adapts before latency actually crosses the threshold.',
    min: 0.3,
    max: 0.95,
    step: 0.05,
    format: fmtPct,
  },
  {
    key: 'criticalRisk',
    label: 'Risk to go offline-first (critical)',
    hint: 'Forecast risk that switches to offline-first ahead of an outage.',
    min: 0.5,
    max: 0.99,
    step: 0.01,
    format: fmtPct,
  },
  {
    key: 'prefetchRisk',
    label: 'Prefetch at risk',
    hint: 'Risk at which caches are warmed even while healthy.',
    min: 0.1,
    max: 0.9,
    step: 0.05,
    format: fmtPct,
  },
  {
    key: 'minConfidence',
    label: 'Minimum confidence',
    hint: 'Forecasts below this confidence never change the mode.',
    min: 0,
    max: 0.9,
    step: 0.05,
    format: fmtPct,
  },
];

/** On/off switch for the self-learning forecast, with what it has learned so far. */
function LearningPanel({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const learning = useApp((st) =>
    st.evaluation?.prediction.status === 'OK' ? st.evaluation.prediction.learning : undefined,
  );
  return (
    <div className="mb-4 rounded-xl border border-line bg-bg/40 p-4 text-sm">
      <label className="flex cursor-pointer items-start gap-4">
        <span className="relative mt-0.5 inline-flex shrink-0">
          <input
            type="checkbox"
            role="switch"
            className="peer sr-only"
            checked={on}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span className="h-6 w-11 rounded-full border border-line-strong bg-surface-3 transition-colors peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent" />
          <span className="absolute left-1 top-1 h-4 w-4 rounded-full bg-muted shadow transition-transform peer-checked:translate-x-5 peer-checked:bg-accent-ink" />
        </span>
        <span>
          <span className="font-medium">Learn from this network</span>
          <span className="mt-1 block text-xs text-muted">
            Each forecast is checked against what actually happened in the next{' '}
            {useSettings.getState().horizonS} s, and the forecast re-weights its signals for this
            network. It learns on this device only; Sim Lab runs are never kept. Off: the hand-set
            weights only.
          </span>
        </span>
      </label>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs">
        <span className="text-muted" data-testid="learning-status">
          {!on
            ? 'Learning is off.'
            : learning
              ? `Learned from ${learning.updates} outcomes (${learning.positives} followed by trouble) · trusts it ${fmtPct(learning.trust)}`
              : 'Waiting for the first forecast.'}
        </span>
        <button
          className="btn btn-sm"
          onClick={() => {
            resetForecastModel();
            logEvent('info', 'Forecast reset to its hand-set weights');
            toast('The forecast forgot what it learned');
          }}
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Forget what it learned
        </button>
      </div>
    </div>
  );
}

export default function Settings() {
  const s = useSettings();
  const unsettled = useApp((st) => st.sync.unsettled);
  const tourDismissed = useTour((st) => st.dismissed);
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
    <>
      <PageHeader
        title="Settings"
        description="Tune how eagerly WebPulse predicts and adapts. Saved on this device; changes apply within a second."
        actions={
          changed ? (
            <button className="btn" onClick={resetSettings}>
              <RotateCcw className="h-4 w-4" aria-hidden />
              Reset to defaults
            </button>
          ) : null
        }
      />
      <div className="stagger grid gap-4 lg:grid-cols-2">
        <Card title="Adaptation" icon={SlidersHorizontal}>
          <label className="flex cursor-pointer items-start gap-4 rounded-xl border border-line bg-bg/40 p-4">
            <span className="relative mt-0.5 inline-flex shrink-0">
              <input
                type="checkbox"
                role="switch"
                className="peer sr-only"
                checked={s.adaptationEnabled}
                onChange={(e) => set({ adaptationEnabled: e.target.checked })}
              />
              <span className="h-6 w-11 rounded-full border border-line-strong bg-surface-3 transition-colors peer-checked:border-accent peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent" />
              <span className="absolute left-1 top-1 h-4 w-4 rounded-full bg-muted shadow transition-transform peer-checked:translate-x-5 peer-checked:bg-accent-ink" />
            </span>
            <span className="text-sm">
              <span className="font-medium">Adapt to network conditions</span>
              <span className="mt-1 block text-xs text-muted">
                Turn off to compare: WebPulse keeps measuring and forecasting, but behaves like a
                conventional app (full media, server search, sync every 3 s, no prefetch). Local
                saving and the queue stay on so no data is put at risk.
              </span>
            </span>
          </label>
          <div className="eyebrow mb-2 mt-5">What each mode does</div>
          <div className="scroll-thin overflow-x-auto">
            <table className="data-table text-xs">
              <thead>
                <tr>
                  <th>Mode</th>
                  <th>Sync</th>
                  <th>Media</th>
                  <th>Cache</th>
                  <th>Compute</th>
                  <th>Probe</th>
                </tr>
              </thead>
              <tbody>
                {NETWORK_MODES.map((m) => {
                  const p = policyFor(m, null);
                  return (
                    <tr key={m}>
                      <td>
                        <span className={`inline-flex items-center gap-1.5 ${MODE_STYLE[m].text}`}>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${MODE_STYLE[m].dot}`}
                            aria-hidden
                          />
                          {MODE_STYLE[m].label}
                        </span>
                      </td>
                      <td className="num">
                        {p.syncPaused
                          ? 'paused'
                          : `${p.syncIntervalMs / 1000}s ×${p.syncBatchSize}${p.compressPayloads ? ' gz' : ''}`}
                      </td>
                      <td>{p.mediaQuality}</td>
                      <td>{p.cacheStrategy === 'cache-first' ? 'cache-first' : 'SWR'}</td>
                      <td>{p.computeLocation}</td>
                      <td className="num">{p.probeIntervalMs / 1000}s</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Prediction & thresholds" icon={Brain}>
          <LearningPanel on={s.learnForecast} onChange={(on) => set({ learnForecast: on })} />
          <div className="space-y-2.5">
            {FIELDS.map((f) => (
              <NumberField
                key={f.key}
                label={f.label}
                hint={f.hint}
                value={s[f.key] as number}
                min={f.min}
                max={f.max}
                step={f.step}
                format={f.format}
                isDefault={s[f.key] === DEFAULT_SETTINGS[f.key]}
                onChange={(v) => set({ [f.key]: v } as Partial<S>)}
              />
            ))}
          </div>
        </Card>

        <Card title="Simulation" icon={FlaskConical}>
          <div className="flex items-center gap-3 rounded-xl border border-line bg-bg/40 p-3.5 text-sm">
            <span
              className={`h-2.5 w-2.5 rounded-full ${simEnabled ? 'bg-mode-healthy' : 'bg-faint'}`}
              aria-hidden
            />
            Server fault injection:
            <span className={`font-medium ${simEnabled ? 'text-mode-healthy' : 'text-muted'}`}>
              {simEnabled === null
                ? 'unknown (server unreachable)'
                : simEnabled
                  ? 'enabled'
                  : 'disabled'}
            </span>
          </div>
          <p className="mt-3 text-xs text-muted">
            Controlled by <code>SIMULATION_ENABLED</code> on the server. Simulated samples are
            labelled Simulated everywhere they appear.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4 text-sm">
            <span>
              <span className="font-medium">Three-minute demo guide</span>
              <span className="block text-xs text-muted">
                {tourDismissed ? 'Hidden from the Overview.' : 'Shown on the Overview.'}
              </span>
            </span>
            <button
              className="btn btn-sm"
              onClick={() => {
                resetTour();
                toast('Demo guide restarted', {
                  tone: 'info',
                  body: 'It is back on the Overview.',
                });
              }}
            >
              Restart the guide
            </button>
          </div>
        </Card>

        <Card title="Data on this device" icon={HardDrive}>
          <div className="flex flex-wrap gap-2">
            <button className="btn" onClick={() => exportData().catch(reportError('Export'))}>
              <Download className="h-4 w-4" aria-hidden />
              Export JSON
            </button>
            <button
              className="btn btn-danger"
              onClick={() => clearLocalData(unsettled).catch(reportError('Clear'))}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Clear local data…
            </button>
          </div>
          <p className="mt-3 text-xs text-muted">
            The export contains tasks, notes, the sync queue, events and measurements, but not the
            workspace token. Clearing starts a fresh workspace; data already on the server stays
            there.
          </p>
        </Card>
      </div>
    </>
  );
}
