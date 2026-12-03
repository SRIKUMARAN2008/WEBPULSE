/**
 * Prequential evaluation of the self-learning forecaster against the hand-set one.
 *
 *   npm run eval:forecast                    # held-out seeds 1-5
 *   npm run eval:forecast -- --seeds 100,101,102   # the seeds the learning settings were chosen on
 *
 * Each seed builds three ~10-minute synthetic sessions with the server's fault model (no server
 * needed, fully deterministic). Both forecasters replay each session in time order, forecasting
 * once a second; the learner learns as it goes, exactly as on a device. Every forecast is scored
 * on an outcome it could not see. Writes docs/benchmark/forecast-learning.{json,md}.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AdaptivePredictor,
  evaluatePredictor,
  HeuristicPredictor,
  SCENARIOS,
  synthesizeSession,
  type PredictionMetrics,
  type Predictor,
  type Scenario,
} from '@webpulse/core';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const seeds = (arg('seeds') ?? '1,2,3,4,5').split(',').map((s) => Number.parseInt(s.trim(), 10));
if (seeds.some((s) => !Number.isInteger(s) || s < 0)) {
  console.error('--seeds must be a comma-separated list of non-negative integers');
  process.exit(1);
}

/** A slow but dependable link (satellite, congested campus Wi-Fi): high, jumpy latency, no outages. */
const steady: Scenario = {
  name: 'steady-high-latency',
  description: 'Slow and jittery but dependable: no outages.',
  phases: [
    {
      name: 'steady',
      durationMs: 60_000,
      from: { latencyMs: 380, jitterMs: 330, failureRate: 0.03, timeoutRate: 0, offline: false },
    },
  ],
};
const deg = SCENARIOS['degrading-network'];
const flaky = SCENARIOS['flaky-commute'];

const STREAMS: { name: string; description: string; scenarios: Scenario[] }[] = [
  {
    name: 'degrading-network ×8',
    description: 'The same network degrading the same way, eight times in a row (about 12 min).',
    scenarios: Array<Scenario>(8).fill(deg),
  },
  {
    name: 'flaky-commute ×8',
    description: 'A train line with tunnels, eight times in a row (about 9 min).',
    scenarios: Array<Scenario>(8).fill(flaky),
  },
  {
    name: 'mixed',
    description:
      'A network that keeps changing character: degrading, steady-but-slow and flaky, interleaved (about 11 min).',
    scenarios: [deg, steady, flaky, steady, deg, flaky, steady, deg, flaky],
  },
];

const FORECASTERS: { label: string; make: () => Predictor }[] = [
  { label: 'Hand-set (prior)', make: () => new HeuristicPredictor() },
  { label: 'Self-learning', make: () => new AdaptivePredictor() },
];

interface Pooled {
  labelled: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  events: number;
  warned: number;
  leadSumMs: number;
  brierSum: number;
  logLossSum: number;
}

const empty = (): Pooled => ({
  labelled: 0,
  tp: 0,
  fp: 0,
  fn: 0,
  tn: 0,
  events: 0,
  warned: 0,
  leadSumMs: 0,
  brierSum: 0,
  logLossSum: 0,
});

function add(p: Pooled, m: PredictionMetrics): void {
  const warned = m.events - m.missedEvents;
  p.labelled += m.labelled;
  p.tp += m.truePositives;
  p.fp += m.falsePositives;
  p.fn += m.falseNegatives;
  p.tn += m.trueNegatives;
  p.events += m.events;
  p.warned += warned;
  p.leadSumMs += (m.meanLeadTimeMs ?? 0) * warned;
  p.brierSum += (m.brierScore ?? 0) * m.labelled;
  p.logLossSum += (m.logLoss ?? 0) * m.labelled;
}

const ratio = (a: number, b: number) => (b === 0 ? null : a / b);

function finish(p: Pooled) {
  const precision = ratio(p.tp, p.tp + p.fp);
  const recall = ratio(p.tp, p.tp + p.fn);
  return {
    labelled: p.labelled,
    truePositives: p.tp,
    falsePositives: p.fp,
    falseNegatives: p.fn,
    trueNegatives: p.tn,
    precision,
    recall,
    f1:
      precision === null || recall === null || precision + recall === 0
        ? null
        : (2 * precision * recall) / (precision + recall),
    falseAlarmRate: ratio(p.fp, p.fp + p.tn),
    events: p.events,
    warnedEvents: p.warned,
    meanLeadTimeS: p.warned === 0 ? null : p.leadSumMs / p.warned / 1000,
    brierScore: ratio(p.brierSum, p.labelled),
    logLoss: ratio(p.logLossSum, p.labelled),
  };
}
type Finished = ReturnType<typeof finish>;

const results = STREAMS.map((stream) => {
  const pooled = FORECASTERS.map(() => empty());
  for (const seed of seeds) {
    const samples = synthesizeSession(stream.scenarios, seed, { gapMs: 20_000 });
    FORECASTERS.forEach((f, i) => add(pooled[i]!, evaluatePredictor(samples, f.make()).metrics));
  }
  return {
    stream: stream.name,
    description: stream.description,
    forecasters: FORECASTERS.map((f, i) => ({ label: f.label, ...finish(pooled[i]!) })),
  };
});

const pct = (v: number | null) => (v === null ? 'N/A' : `${(v * 100).toFixed(1)}%`);
const fix = (d: number) => (v: number | null) => (v === null ? 'N/A' : v.toFixed(d));
const ROWS: { label: string; cell: (r: Finished) => string; better: string }[] = [
  { label: 'Brier score', cell: (r) => fix(3)(r.brierScore), better: 'lower' },
  { label: 'Log loss', cell: (r) => fix(3)(r.logLoss), better: 'lower' },
  { label: 'Precision', cell: (r) => pct(r.precision), better: 'higher' },
  { label: 'Recall (per forecast)', cell: (r) => pct(r.recall), better: 'higher' },
  { label: 'F1', cell: (r) => fix(2)(r.f1), better: 'higher' },
  { label: 'False-alarm rate', cell: (r) => pct(r.falseAlarmRate), better: 'lower' },
  {
    label: 'Degradations warned beforehand',
    cell: (r) => `${r.warnedEvents} of ${r.events}`,
    better: 'higher',
  },
  {
    label: 'Mean warning lead',
    cell: (r) => (r.meanLeadTimeS === null ? 'N/A' : `${r.meanLeadTimeS.toFixed(1)} s`),
    better: 'higher',
  },
];

const md: string[] = [
  `## Forecast learning: prequential evaluation, seeds ${seeds.join(', ')}`,
  '',
  'Generated by `npm run eval:forecast`. Both forecasters see the same synthetic sample streams in time order and forecast once a second; the self-learning one learns from each outcome as soon as its 15 s horizon has passed, exactly as it does in the app. Every forecast is scored on an outcome it could not have seen. Same event definition and labelling as the live benchmark ([methodology](methodology.md#prediction-evaluation)). Counts are pooled over seeds.',
  '',
];
for (const r of results) {
  const [a, b] = r.forecasters;
  md.push(`### ${r.stream}`, '', r.description, '');
  md.push(`| Metric | ${a!.label} | ${b!.label} | Better |`, '|---|---|---|---|');
  for (const row of ROWS)
    md.push(`| ${row.label} | ${row.cell(a!)} | ${row.cell(b!)} | ${row.better} |`);
  md.push(`| Labelled forecasts | ${a!.labelled} | ${b!.labelled} | |`, '');
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dir = path.join(root, 'docs/benchmark');
mkdirSync(dir, { recursive: true });
writeFileSync(
  path.join(dir, 'forecast-learning.json'),
  `${JSON.stringify({ generatedAt: new Date().toISOString(), seeds, results }, null, 2)}\n`,
);
writeFileSync(path.join(dir, 'forecast-learning.md'), `${md.join('\n')}\n`);
console.log(md.join('\n'));
console.log(`\nWrote ${path.relative(root, path.join(dir, 'forecast-learning.md'))} and .json`);
