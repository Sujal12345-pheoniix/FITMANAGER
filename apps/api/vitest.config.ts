import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

const env = loadEnv('test', process.cwd(), '');
const testDbUrl =
  env.TEST_DATABASE_URL ?? 'postgresql://fitmanager:fitmanager_dev@localhost:5432/fitmanager_test';

// The suite truncates every table. Refuse anything that is not a local database.
const host = new URL(testDbUrl).hostname;
if (!['localhost', '127.0.0.1', '::1', 'postgres'].includes(host) && env.ALLOW_REMOTE_TEST_DB !== '1') {
  throw new Error(`Refusing to run tests against non-local database host "${host}".`);
}

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    // One shared database: run files sequentially.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: testDbUrl,
      DIRECT_URL: testDbUrl,
      SESSION_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      WEB_ORIGIN: 'http://localhost:3000',
      LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
      // Messages are recorded as SIMULATED; tests swap in fake providers where they need to.
      MESSAGING_SIMULATE: 'true',
      WHATSAPP_APP_SECRET: 'test-app-secret',
      WHATSAPP_VERIFY_TOKEN: 'test-verify-token',
      // Uploaded files go to a throwaway folder, never the development one.
      STORAGE_DIR: path.join(tmpdir(), 'fitmanager-test-uploads'),
    },
  },
});
