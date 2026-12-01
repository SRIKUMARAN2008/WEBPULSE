import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    environment: 'node',
    // Starting an embedded PGlite database takes a few seconds alone, but well over 30 s when
    // several files do it at once next to the real-time benchmark test. The generous limits only
    // matter on a busy machine; a hung test still fails, just later.
    testTimeout: 60_000,
    hookTimeout: 120_000,
    // Cap parallel files so wall-clock-sensitive tests (simulated latency, the benchmark) aren't
    // starved of CPU on small CI runners.
    maxWorkers: 4,
  },
});
