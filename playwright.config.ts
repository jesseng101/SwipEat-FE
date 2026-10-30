import { defineConfig, devices } from '@playwright/test';

import { BASE_URL } from './playwright/support/env';

/**
 * EPIC 2 end-to-end tests (task E2-T20). They drive the real frontend and the real backend:
 *
 *   local   E2E_ENV unset      → http://localhost:5173 + http://localhost:4000 (start both first)
 *   staging E2E_ENV=staging    → https://swipeat-staging.vercel.app + the staging backend
 *
 * Each scenario creates its own room with several browser contexts (one per participant), so the
 * tests can run again without cleanup. They run one at a time: every scenario uses 2–4 browsers.
 */
export default defineConfig({
  testDir: './playwright/tests',
  outputDir: './artifacts/playwright',
  globalSetup: './playwright/support/global-setup.ts',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  // One scenario can fail on an intermittent frontend race (see playwright/README.md, "Known
  // issues"); a pass on retry is reported as "flaky" so the problem stays visible.
  retries: 2,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'artifacts/playwright-report' }]],
  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // Locally the installed Chrome is used (no browser download); in CI run
    // `npx playwright install --with-deps chromium` and the bundled Chromium is used.
    ...(process.env.CI ? {} : { channel: 'chrome' }),
  },
  projects: [
    {
      name: 'epic2',
      use: { ...devices['Desktop Chrome'], channel: process.env.CI ? undefined : 'chrome' },
    },
  ],
});
