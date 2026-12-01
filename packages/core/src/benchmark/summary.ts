import type { BenchmarkResult, ClientResult } from './runner.js';

export interface ClientSummary {
  intendedWrites: number;
  acked: number;
  lost: number;
  duplicates: number;
  integrityMismatches: number;
  blockedMs: number;
  maxBlockedMs: number;
  /** Mean over runs that drained; null when none did (or for the baseline, which has no queue). */
  meanDrainMs: number | null;
  requests: number;
  bytesSent: number;
}

export interface BenchmarkSummary {
  runs: number;
  seeds: number[];
  scenario: string;
  baseline: ClientSummary;
  webpulse: ClientSummary;
  /** Prediction counts pooled over all runs, and the metrics computed from the pooled counts. */
  prediction: {
    labelled: number;
    truePositives: number;
    falsePositives: number;
    falseNegatives: number;
    trueNegatives: number;
    precision: number | null;
    recall: number | null;
    f1: number | null;
    falseAlarmRate: number | null;
    events: number;
    missedEvents: number;
    meanLeadTimeS: number | null;
  };
  /** Mean over runs where it happened; null if it never did. */
  meanOfflineFirstLeadS: number | null;
  offlineFirstBeforeOutage: number;
}

const ratio = (a: number, b: number) => (b === 0 ? null : a / b);
const mean = (xs: number[]) => (xs.length === 0 ? null : xs.reduce((s, x) => s + x, 0) / xs.length);

function sumClient(results: ClientResult[]): ClientSummary {
  const s = (pick: (r: ClientResult) => number) => results.reduce((a, r) => a + pick(r), 0);
  return {
    intendedWrites: s((r) => r.intendedWrites),
    acked: s((r) => r.acked),
    lost: s((r) => r.lost),
    duplicates: s((r) => r.duplicates),
    integrityMismatches: s(
      (r) => r.integrity.missing + r.integrity.wrongFields + r.integrity.extra,
    ),
    blockedMs: s((r) => r.blockedMs),
    maxBlockedMs: Math.max(0, ...results.map((r) => r.maxBlockedMs)),
    meanDrainMs: mean(results.flatMap((r) => (r.drainMs === null ? [] : [r.drainMs]))),
    requests: s((r) => r.requests),
    bytesSent: s((r) => r.bytesSent),
  };
}

export function summariseRuns(results: BenchmarkResult[]): BenchmarkSummary {
  const p = (pick: (r: BenchmarkResult) => number) => results.reduce((a, r) => a + pick(r), 0);
  const tp = p((r) => r.prediction.truePositives);
  const fp = p((r) => r.prediction.falsePositives);
  const fn = p((r) => r.prediction.falseNegatives);
  const tn = p((r) => r.prediction.trueNegatives);
  const precision = ratio(tp, tp + fp);
  const recall = ratio(tp, tp + fn);
  // Lead time pooled over the warned events of every run.
  const leads = results.flatMap((r) =>
    r.prediction.meanLeadTimeMs === null
      ? []
      : Array<number>(r.prediction.events - r.prediction.missedEvents).fill(
          r.prediction.meanLeadTimeMs,
        ),
  );
  const offlineLeads = results.flatMap((r) =>
    r.offlineFirstLeadS === null ? [] : [r.offlineFirstLeadS],
  );
  return {
    runs: results.length,
    seeds: results.map((r) => r.seed),
    scenario: results[0]?.scenario ?? '',
    baseline: sumClient(results.map((r) => r.baseline)),
    webpulse: sumClient(results.map((r) => r.webpulse)),
    prediction: {
      labelled: p((r) => r.prediction.labelled),
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
      trueNegatives: tn,
      precision,
      recall,
      f1:
        precision === null || recall === null || precision + recall === 0
          ? null
          : (2 * precision * recall) / (precision + recall),
      falseAlarmRate: ratio(fp, fp + tn),
      events: p((r) => r.prediction.events),
      missedEvents: p((r) => r.prediction.missedEvents),
      meanLeadTimeS: leads.length === 0 ? null : mean(leads)! / 1000,
    },
    meanOfflineFirstLeadS: mean(offlineLeads),
    offlineFirstBeforeOutage: offlineLeads.length,
  };
}

const na = (v: number | null, fmt: (x: number) => string) => (v === null ? 'N/A' : fmt(v));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Markdown report used for the README figures. */
export function summaryMarkdown(summary: BenchmarkSummary, results: BenchmarkResult[]): string {
  const b = summary.baseline;
  const w = summary.webpulse;
  const pr = summary.prediction;
  const rows: [string, string, string][] = [
    ['Intended writes', String(b.intendedWrites), String(w.intendedWrites)],
    ['Acknowledged by the server', String(b.acked), String(w.acked)],
    ['Lost', String(b.lost), String(w.lost)],
    ['Duplicated', String(b.duplicates), String(w.duplicates)],
    [
      'Final-state mismatches (integrity diff)',
      String(b.integrityMismatches),
      String(w.integrityMismatches),
    ],
    ['Total time user actions waited on the network', secs(b.blockedMs), secs(w.blockedMs)],
    ['Longest single wait', secs(b.maxBlockedMs), secs(w.maxBlockedMs)],
    ['Queue drain after reconnect (mean)', 'no queue', na(w.meanDrainMs, secs)],
    ['HTTP requests', String(b.requests), String(w.requests)],
  ];
  const lines = [
    `## Benchmark: ${summary.scenario}, ${summary.runs} run(s), seeds ${summary.seeds.join(', ')}`,
    '',
    '| Metric | Reactive baseline | WebPulse |',
    '|---|---|---|',
    ...rows.map((r) => `| ${r.join(' | ')} |`),
    '',
    '### Prediction (pooled over runs)',
    '',
    '| Metric | Value | From |',
    '|---|---|---|',
    `| Precision | ${na(pr.precision, pct)} | ${pr.truePositives} TP / ${pr.truePositives + pr.falsePositives} warnings |`,
    `| Recall | ${na(pr.recall, pct)} | ${pr.truePositives} TP / ${pr.truePositives + pr.falseNegatives} predictions followed by an event |`,
    `| F1 | ${na(pr.f1, (x) => x.toFixed(2))} | |`,
    `| False-alarm rate | ${na(pr.falseAlarmRate, pct)} | ${pr.falsePositives} FP / ${pr.falsePositives + pr.trueNegatives} predictions with no event |`,
    `| Degradation events | ${pr.events} | ${pr.missedEvents} with no warning beforehand |`,
    `| Mean warning lead time | ${na(pr.meanLeadTimeS, (x) => `${x.toFixed(1)} s`)} | over warned events |`,
    `| Labelled predictions | ${pr.labelled} | one per second while not already degraded |`,
    `| Offline-first engaged before the outage | ${summary.offlineFirstBeforeOutage} of ${summary.runs} runs | mean ${na(summary.meanOfflineFirstLeadS, (x) => `${x.toFixed(1)} s`)} ahead |`,
    '',
    '### Per run',
    '',
    '| Seed | Baseline lost | WebPulse lost | WebPulse dup. | WebPulse drain | Offline-first lead | Samples |',
    '|---|---|---|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.seed} | ${r.baseline.lost} | ${r.webpulse.lost} | ${r.webpulse.duplicates} | ${na(r.webpulse.drainMs, secs)} | ${na(r.offlineFirstLeadS, (x) => `${x} s`)} | ${r.samples} |`,
    ),
  ];
  return lines.join('\n') + '\n';
}
