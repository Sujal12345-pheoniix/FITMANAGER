import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against their own stack, never the development one:
 * an API on :4100 using a local `fitmanager_e2e` database (emptied and seeded on every run)
 * and a production build of the web app on :3100 (built into `.next-e2e`).
 *
 *   npm run test:e2e -w @fitmanager/web
 *
 * Needs the local Postgres from `npm run db:up`. Redis and email are left off: messages stay
 * in the outbox (the app inbox still shows them) and invite links are read from the screen.
 */
const API_PORT = 4100;
const WEB_PORT = 3100;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? 'postgresql://fitmanager:fitmanager_dev@localhost:5432/fitmanager_e2e';

// The seed gives every demo account this password; the specs read it back from here.
process.env.E2E_PASSWORD ??= 'E2e-Password-2026';

const apiEnv: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: String(API_PORT),
  WEB_ORIGIN: WEB_URL,
  DATABASE_URL: E2E_DATABASE_URL,
  DIRECT_URL: E2E_DATABASE_URL,
  SESSION_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123456789',
  SEED_PASSWORD: process.env.E2E_PASSWORD,
  LOG_LEVEL: 'warn',
  MESSAGING_SIMULATE: 'true',
  STORAGE_DIR: path.join(tmpdir(), 'fitmanager-e2e-uploads'),
  // Set but empty, so nothing is picked up from apps/api/.env: no queue, no email, no push.
  REDIS_URL: '',
  SMTP_URL: '',
  VAPID_PUBLIC_KEY: '',
  VAPID_PRIVATE_KEY: '',
};

export default defineConfig({
  testDir: './e2e',
  // The specs share one seeded database and walk through flows in order.
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never' }]],
  globalTeardown: './e2e/global-teardown.ts',
  use: {
    baseURL: WEB_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Generous, for slower machines.
    navigationTimeout: 90_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npx tsx scripts/e2e-prepare.ts && npx tsx src/server.ts',
      cwd: '../api',
      url: `http://localhost:${API_PORT}/health/live`,
      env: apiEnv,
      reuseExistingServer: false,
      timeout: 180_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // A production build: no on-demand compiling or hot reload to race the tests.
      command: `npx next build && npx next start -p ${WEB_PORT}`,
      url: `${WEB_URL}/login`,
      env: { API_URL: `http://localhost:${API_PORT}`, NEXT_DIST_DIR: '.next-e2e', NEXT_TELEMETRY_DISABLED: '1' },
      reuseExistingServer: false,
      timeout: 420_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
