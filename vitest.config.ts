import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'],
    environment: 'node',
    // Starting an embedded PGlite database takes a few seconds when several test files do it
    // in parallel.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
