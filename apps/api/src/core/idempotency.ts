/**
 * Idempotent writes (ADR-08).
 *
 * Money-moving endpoints accept an `Idempotency-Key` header. The business write and the
 * stored response commit in ONE transaction, so either both exist or neither does:
 *  - a retry with the same key and body replays the stored response (no second write);
 *  - the same key with a different body or user is refused (422);
 *  - concurrent requests with one key are serialised by a transaction-scoped advisory lock.
 */
import type { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { tenantContext } from './auth';
import { AppError, badRequest } from './errors';
import { discardAfterCommit, flushAfterCommit } from './queue';
import { sha256 } from './security';
import type { TenantDb } from './tenant-db';

export type TenantTx = Parameters<Parameters<TenantDb['$transaction']>[0]>[0];

export interface WriteResult<T> {
  status: number;
  body: T;
}

const KEY_RE = /^[A-Za-z0-9_-]{8,100}$/;

/**
 * Interactive transaction with timeouts that suit a hosted database. Each query inside is one
 * network round trip, so a registration with a sale is ~45 sequential trips: about 1 s next to
 * the database, but over 20 s from a developer laptop to a far-away region. Production should
 * run the API in the database's region (see ROADMAP, Phase 8).
 */
export function inTransaction<T>(db: TenantDb, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  return db.$transaction(fn, { maxWait: 10_000, timeout: 45_000 });
}

export async function idempotentWrite<T>(
  req: Request,
  res: Response,
  route: string,
  work: (tx: TenantTx) => Promise<WriteResult<T>>,
): Promise<void> {
  const { db, tenantId, auth } = tenantContext(req);
  const key = req.get('Idempotency-Key');
  if (key !== undefined && !KEY_RE.test(key)) {
    throw badRequest('Idempotency-Key must be 8–100 letters, digits, - or _');
  }
  const requestHash = sha256(JSON.stringify({ route, body: req.body ?? null }));

  const result = await inTransaction(db, async (tx) => {
    discardAfterCommit(req); // a retried transaction starts with a clean list
    if (key) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${tenantId}:${key}`}))`;
      const prior = await tx.idempotencyKey.findUnique({ where: { tenantId_key: { tenantId, key } } });
      if (prior) {
        if (prior.requestHash !== requestHash || prior.userId !== auth.user.id) {
          throw new AppError(
            422,
            'IDEMPOTENCY_KEY_REUSED',
            'This request key was already used for a different request',
          );
        }
        return { status: prior.statusCode, body: prior.response as T, replayed: true };
      }
    }
    const out = await work(tx);
    if (key) {
      await tx.idempotencyKey.create({
        data: {
          tenantId,
          key,
          userId: auth.user.id,
          route,
          requestHash,
          statusCode: out.status,
          response: out.body as Prisma.InputJsonValue,
        },
      });
    }
    return { ...out, replayed: false };
  }).catch((err: unknown) => {
    discardAfterCommit(req);
    throw err;
  });

  // Committed: messages created by the write (receipts, welcome) can go to the queue now.
  await flushAfterCommit(req);
  if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(result.status).json(result.body);
}
