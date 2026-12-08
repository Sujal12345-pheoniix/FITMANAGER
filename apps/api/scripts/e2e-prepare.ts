/**
 * Prepares the end-to-end database: creates it if missing, applies migrations, empties every
 * table and seeds the demo gym. Run by the Playwright config before it starts the e2e API.
 *
 * It empties the whole database, so it refuses anything but a local database whose name
 * ends in _e2e.
 */
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const parsed = new URL(url);
const dbName = parsed.pathname.replace(/^\//, '');
if (!['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)) {
  throw new Error(`Refusing to prepare a non-local e2e database (host "${parsed.hostname}")`);
}
if (!/^[a-z0-9_]+_e2e$/.test(dbName)) {
  throw new Error(`Refusing to prepare "${dbName}": the e2e database name must end in _e2e`);
}
if (process.env.DIRECT_URL !== url) {
  // Prisma migrations use DIRECT_URL. A different one would migrate some other database.
  throw new Error('DIRECT_URL must equal DATABASE_URL for the e2e database');
}

async function main() {
  const adminUrl = new URL(url!);
  adminUrl.pathname = '/postgres';
  const admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
  try {
    const found = await admin.$queryRaw<{ n: number }[]>`SELECT 1 AS n FROM pg_database WHERE datname = ${dbName}`;
    if (found.length === 0) await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.$disconnect();
  }

  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: process.env });

  const db = new PrismaClient({ datasourceUrl: url });
  try {
    const tables = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length > 0) {
      await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
    }
  } finally {
    await db.$disconnect();
  }

  execSync('npx tsx prisma/seed.ts', { stdio: 'inherit', env: process.env });
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
