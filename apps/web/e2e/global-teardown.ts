import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * The e2e dev server builds into `.next-e2e`, and Next rewrites next-env.d.ts to point there.
 * Put the committed version back so a test run leaves no change behind.
 */
export default function globalTeardown() {
  const file = path.join(__dirname, '..', 'next-env.d.ts');
  const text = readFileSync(file, 'utf8');
  const restored = text.replaceAll('./.next-e2e/', './.next/');
  if (restored !== text) writeFileSync(file, restored);
}
