/**
 * Reference figures from `npm run bench` (degrading-network, seeds 1–3, re-run 1 Dec), as in the
 * README and docs/benchmark/results-degrading-network.md. Shown as measured, including the row
 * where WebPulse is slower.
 */
export const REFERENCE_RUN = {
  scenario: 'degrading-network',
  runs: 3,
  seeds: '1, 2, 3',
  reportPath: 'docs/benchmark/results-degrading-network.md',
} as const;

export const REFERENCE_RESULTS: {
  label: string;
  baseline: string;
  queue: string;
  webpulse: string;
}[] = [
  { label: 'Writes lost, of 420', baseline: '144', queue: '0', webpulse: '0' },
  { label: 'Time users waited on the network', baseline: '230.6 s', queue: '0 s', webpulse: '0 s' },
  { label: 'Failed sync requests', baseline: '144', queue: '18', webpulse: '1' },
  { label: 'Request body sent', baseline: '21.0 KB', queue: '171.9 KB', webpulse: '67.5 KB' },
  { label: 'Action to server confirmation', baseline: '0.5 s', queue: '8.5 s', webpulse: '10.2 s' },
];

/** Prediction quality pooled over the same three runs, with the counts behind each figure. */
export const REFERENCE_PREDICTION: { label: string; value: string; from: string }[] = [
  { label: 'Offline-first before the outage', value: '3 of 3 runs', from: 'mean 17.4 s ahead' },
  {
    label: 'Warned before degradation',
    value: '3 of 3 events',
    from: 'mean 4.3 s ahead',
  },
  { label: 'Precision', value: '100%', from: '13 TP / 13 warnings' },
  { label: 'False-alarm rate', value: '0%', from: '0 FP / 24 quiet predictions' },
  { label: 'Recall, per prediction', value: '28.9%', from: '13 / 45 in the horizon' },
];

/**
 * Why the two lead times differ, in one sentence. The 15 s horizon is how far the forecast looks,
 * not a promised lead time; the two figures are measured to different moments.
 */
export const LEAD_TIME_NOTE =
  "The 15 s is the forecast's look-ahead window, not a promised lead time: it first warned a mean 4.3 s before the network began to count as degraded (median latency over 800 ms), and that rising forecast had already switched the app to offline-first a mean 17.4 s before the full outage, which comes later.";
