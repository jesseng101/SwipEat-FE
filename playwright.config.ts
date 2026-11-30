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
  retries: process.env.CI ? 1 : 0,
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
  // With VITE_ENABLE_EPIC3_VOTING=true the deck route always hands over to /vote, so the EPIC 2
  // specs (which read the deck screen) cannot run on that build: run `--project=epic2` on a
  // voting-off build and `--project=epic3` (specs 14 and 15) on a voting-on build.
  projects: [
    {
      name: 'epic4',
      testMatch: /epic4-.*\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        channel: undefined,
        // Ballot choices and session tokens must not enter recordings.
        trace: { mode: 'retain-on-failure', screenshots: false, snapshots: false, sources: false },
        screenshot: 'off',
        video: 'off',
      },
    },
    {
      name: 'epic2',
      testIgnore: [/1[4-7]-voting.*\.spec\.ts/, /epic4-.*\.spec\.ts/],
      use: { ...devices['Desktop Chrome'], channel: process.env.CI ? undefined : 'chrome' },
    },
    {
      name: 'epic3',
      testMatch: /1[4-7]-voting.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], channel: process.env.CI ? undefined : 'chrome' },
    },
  ],
});
