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
  failedRequests: number;
  probeRequests: number;
  bytesSent: number;
  /** Mean time from the user's action to the server confirming it, over every acked write. */
  meanAckDelayMs: number | null;
  /** Worst per-run 95th percentile of that delay. */
  p95AckDelayMs: number | null;
}

export interface BenchmarkSummary {
  runs: number;
  seeds: number[];
  scenario: string;
  baseline: ClientSummary;
  /** Offline queue without prediction; null if any run predates this control. */
  queueOnly: ClientSummary | null;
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
    /** Brier score pooled over every labelled prediction of every run (lower is better). */
    brierScore: number | null;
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
    failedRequests: s((r) => r.failedRequests ?? 0),
    probeRequests: s((r) => r.probeRequests ?? 0),
    bytesSent: s((r) => r.bytesSent),
    // Weighted by acked writes, so runs combine correctly.
    meanAckDelayMs: (() => {
      const with_ = results.filter((r) => r.meanAckDelayMs != null && r.acked > 0);
      const n = with_.reduce((a, r) => a + r.acked, 0);
      return n === 0 ? null : with_.reduce((a, r) => a + r.meanAckDelayMs! * r.acked, 0) / n;
    })(),
    p95AckDelayMs: (() => {
      const xs = results.flatMap((r) => (r.p95AckDelayMs == null ? [] : [r.p95AckDelayMs]));
      return xs.length === 0 ? null : Math.max(...xs);
    })(),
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
    queueOnly: results.every((r) => r.queueOnly)
      ? sumClient(results.map((r) => r.queueOnly!))
      : null,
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
      brierScore: (() => {
        const scored = results.filter((r) => r.prediction.brierScore != null);
        const n = scored.reduce((a, r) => a + r.prediction.labelled, 0);
        return n === 0
          ? null
          : scored.reduce((a, r) => a + r.prediction.brierScore! * r.prediction.labelled, 0) / n;
      })(),
    },
    meanOfflineFirstLeadS: mean(offlineLeads),
    offlineFirstBeforeOutage: offlineLeads.length,
  };
}

const na = (v: number | null, fmt: (x: number) => string) => (v === null ? 'N/A' : fmt(v));
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

/** Markdown report used for the README figures. */
export function summaryMarkdown(summary: BenchmarkSummary, results: BenchmarkResult[]): string {
  const b = summary.baseline;
  const q = summary.queueOnly;
  const w = summary.webpulse;
  const pr = summary.prediction;
  const cols: ClientSummary[] = q ? [b, q, w] : [b, w];
  const row = (label: string, f: (c: ClientSummary, i: number) => string) =>
    `| ${label} | ${cols.map(f).join(' | ')} |`;
  const queued = (c: ClientSummary, i: number, v: string) => (i === 0 ? 'no queue' : v);
  const lines = [
    `## Benchmark: ${summary.scenario}, ${summary.runs} run(s), seeds ${summary.seeds.join(', ')}`,
    '',
    q
      ? '| Metric | Reactive baseline | Queue only (no prediction) | WebPulse |'
      : '| Metric | Reactive baseline | WebPulse |',
    q ? '|---|---|---|---|' : '|---|---|---|',
    row('Intended writes', (c) => String(c.intendedWrites)),
    row('Acknowledged by the server', (c) => String(c.acked)),
    row('Lost', (c) => String(c.lost)),
    row('Duplicated', (c) => String(c.duplicates)),
    row('Final-state mismatches (integrity diff)', (c) => String(c.integrityMismatches)),
    row('Total time user actions waited on the network', (c) => secs(c.blockedMs)),
    row('Longest single wait', (c) => secs(c.maxBlockedMs)),
    row('Action to server confirmation (mean)', (c) => na(c.meanAckDelayMs, secs)),
    row('Action to server confirmation (worst run p95)', (c) => na(c.p95AckDelayMs, secs)),
    row('Queue drain after reconnect (mean)', (c, i) => queued(c, i, na(c.meanDrainMs, secs))),
    row('Write/sync requests', (c) => String(c.requests)),
    row('Failed write/sync requests (timeout, dropped, non-2xx)', (c) => String(c.failedRequests)),
    row('Connectivity probes', (c) => String(c.probeRequests)),
    row('Request body bytes sent', (c) => kb(c.bytesSent)),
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
    `| Brier score | ${na(pr.brierScore ?? null, (x) => x.toFixed(3))} | mean (risk − outcome)², lower is better |`,
    `| Labelled predictions | ${pr.labelled} | one per second while not already degraded |`,
    `| Offline-first engaged before the outage | ${summary.offlineFirstBeforeOutage} of ${summary.runs} runs | mean ${na(summary.meanOfflineFirstLeadS, (x) => `${x.toFixed(1)} s`)} ahead |`,
    '',
    '### Per run',
    '',
    '| Seed | Baseline lost | Queue-only lost / failed req. | WebPulse lost / failed req. | WebPulse dup. | WebPulse drain | Offline-first lead | Samples |',
    '|---|---|---|---|---|---|---|---|',
    ...results.map(
      (r) =>
        `| ${r.seed} | ${r.baseline.lost} | ${r.queueOnly ? `${r.queueOnly.lost} / ${r.queueOnly.failedRequests}` : 'N/A'} | ${r.webpulse.lost} / ${r.webpulse.failedRequests ?? 'N/A'} | ${r.webpulse.duplicates} | ${na(r.webpulse.drainMs, secs)} | ${na(r.offlineFirstLeadS, (x) => `${x} s`)} | ${r.samples} |`,
    ),
  ];
  return lines.join('\n') + '\n';
}
