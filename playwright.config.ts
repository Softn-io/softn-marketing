import { defineConfig, devices } from '@playwright/test'

import { resolveBookingLinkSecret } from './e2e/support/bookingLinkSecret'

/** Dedicated port so the suite never reuses a developer's `next dev` on 3000. */
const PORT = 3100

const startCommand = `exec ./node_modules/.bin/next start -p ${PORT}`

/** CI downloads the build job's output and sets PLAYWRIGHT_SKIP_BUILD so the suite does not rebuild. */
const webServerCommand = process.env.PLAYWRIGHT_SKIP_BUILD
  ? startCommand
  : `./node_modules/.bin/next build && ${startCommand}`

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  globalTimeout: 900_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'on-first-retry',
    // A service worker would serve its own cached responses in front of the page routes and could
    // answer an Umami request itself, bypassing the guard.
    serviceWorkers: 'block',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  expect: {
    toHaveScreenshot: {
      // The visual suite runs only with PLAYWRIGHT_VISUAL=1, as a local opt-in — CI never runs it —
      // inside the Playwright Docker image on linux/arm64, where the committed baselines are
      // generated and compared. Two identical runs in that image diff 0 px on 41 of 42 snapshots;
      // the footer shot at 375 px measured 576 pixels (0.0023 of its pixels) of sub-pixel text
      // anti-aliasing noise between runs, so the tolerance sits just above it and absorbs that
      // single-run wobble without masking a real layout regression.
      maxDiffPixelRatio: 0.003,
    },
  },
  webServer: {
    command: webServerCommand,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      ENABLE_PREVIEW_ROUTE: 'true',
      // The Route Handlers call their providers server-side, where page.route cannot intercept:
      // blanking every provider key (process.env wins over env files; lib/env/env treats '' as
      // unset) so no run can ever reach Google, Baserow or the model — or the Upstash
      // rate-limit store, which a production server without it fails closed on (CI runs `next
      // start` with no store; a local `.env.local` holding the Upstash variables must not make
      // a local run answer differently than CI).
      BASEROW_API_URL: '',
      BASEROW_TOKEN: '',
      BASEROW_WAITLIST_TABLE_ID: '',
      BASEROW_LEADS_TABLE_ID: '',
      GOOGLE_SERVICE_ACCOUNT_EMAIL: '',
      GOOGLE_CALENDAR_ID: '',
      GCP_PROJECT_NUMBER: '',
      GCP_WORKLOAD_IDENTITY_POOL_ID: '',
      GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID: '',
      VERCEL_OIDC_TOKEN: '',
      MISTRAL_API_KEY: '',
      UPSTASH_REDIS_REST_URL: '',
      UPSTASH_REDIS_REST_TOKEN: '',
      // Signing secret of the manage links. Default: the test-only value of
      // e2e/support/bookingLinkSecret.ts (a fixed fixture, never a real secret), so the manage
      // suite signs tokens with the very value the server verifies with no command configuration
      // at all; a `BOOKING_LINK_SECRET` set in the environment of the command still wins. It is
      // never written to any .env file.
      BOOKING_LINK_SECRET: resolveBookingLinkSecret(),
    },
  },
})
