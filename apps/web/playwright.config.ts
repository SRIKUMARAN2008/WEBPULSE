import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the production build served by the real API server (embedded
 * in-memory PGlite, simulation enabled). Run `npm run build` first; `npm run e2e` does both.
 */
const PORT = Number(process.env.E2E_PORT ?? 8799);
// Installed Google Chrome by default; E2E_CHANNEL=bundled uses Playwright's own Chromium.
const CHANNEL = process.env.E2E_CHANNEL ?? 'chrome';
const channel = CHANNEL === 'bundled' ? undefined : CHANNEL;
// Point at an already-running server (e.g. one backed by Neon) instead of starting one.
const EXTERNAL = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: EXTERNAL ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], channel },
      testIgnore: /mobile\.spec/,
    },
    {
      name: 'mobile',
      use: { ...devices['Pixel 7'], channel },
      testMatch: /mobile\.spec/,
    },
  ],
  webServer: EXTERNAL
    ? undefined
    : {
        command: 'npm run start -w @webpulse/server',
        cwd: '../..',
        url: `http://localhost:${PORT}/api/health`,
        reuseExistingServer: false,
        timeout: 60_000,
        env: {
          PORT: String(PORT),
          PGLITE_DIR: 'memory',
          SIMULATION_ENABLED: 'true',
          SIM_HANG_MS: '3000',
          LOG_REQUESTS: 'false',
          WEB_DIST: '../web/dist',
          RATE_LIMIT_PER_MIN: '100000',
        },
      },
});
