import { execSync } from 'node:child_process';
import type { TestProject } from 'vitest/node';

/**
 * Applies all migrations to the test database once per run. Global setup runs outside the
 * test workers, so the test env must be passed explicitly, or Prisma would read .env.
 */
export default function setup(project: TestProject) {
  const env = project.config.env as Record<string, string>;
  if (!env.DATABASE_URL) throw new Error('Test DATABASE_URL is not set');
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: env.DATABASE_URL, DIRECT_URL: env.DIRECT_URL },
  });
}
