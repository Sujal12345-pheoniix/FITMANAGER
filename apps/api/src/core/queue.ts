/**
 * BullMQ queues on Redis (ADR-10). The database is the source of truth: every job points at a
 * row (a Notification or an ImportJob) that already exists. If Redis is missing or down, the
 * row simply waits; the worker's sweeper queues anything left behind once Redis is back.
 */
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { config, isTest } from './config';
import { logger } from './logger';

export const QUEUES = {
  delivery: 'fm-delivery',
  scheduler: 'fm-scheduler',
  imports: 'fm-imports',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** Delivery retries for temporary failures: 5 attempts, 30 s doubling (about 15 min in total). */
export const DELIVERY_ATTEMPTS = 5;

let connection: Redis | null | undefined;
const queues = new Map<QueueName, Queue>();

export function redisConnection(): Redis | null {
  if (connection !== undefined) return connection;
  if (!config.REDIS_URL || isTest) {
    connection = null;
    return null;
  }
  // BullMQ requires maxRetriesPerRequest: null for blocking commands.
  connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
  connection.on('error', (err) => logger.warn({ err: err.message }, 'redis connection error'));
  return connection;
}

export function getQueue(name: QueueName): Queue | null {
  const conn = redisConnection();
  if (!conn) return null;
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, { connection: conn });
    queues.set(name, q);
  }
  return q;
}

export function queueEnabled(): boolean {
  return redisConnection() !== null;
}

/** Queue notifications for delivery. Returns false (and leaves them PENDING) if Redis is unavailable. */
export async function enqueueDelivery(notificationIds: string[]): Promise<boolean> {
  if (notificationIds.length === 0) return true;
  const q = getQueue(QUEUES.delivery);
  if (!q) return false;
  try {
    await q.addBulk(
      notificationIds.map((id) => ({
        name: 'deliver',
        data: { notificationId: id },
        opts: {
          // One queued job per notification at a time.
          jobId: `n-${id}`,
          attempts: DELIVERY_ATTEMPTS,
          backoff: { type: 'exponential', delay: 30_000 },
          // The delivery log lives in the database. Removing finished jobs also frees the job ID
          // so a manual retry can queue the same notification again.
          removeOnComplete: true,
          removeOnFail: true,
        },
      })),
    );
    return true;
  } catch (err) {
    logger.warn({ err: (err as Error).message, count: notificationIds.length }, 'could not queue notifications');
    return false;
  }
}

export async function enqueueImport(importJobId: string): Promise<boolean> {
  const q = getQueue(QUEUES.imports);
  if (!q) return false;
  try {
    await q.add('import-members', { importJobId }, { jobId: `i-${importJobId}`, attempts: 1, removeOnComplete: true, removeOnFail: true });
    return true;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, 'could not queue import');
    return false;
  }
}

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
  if (connection) await connection.quit().catch(() => undefined);
  connection = undefined;
}

// ---------------------------------------------------------------------------- after-commit hooks

const afterCommit = new WeakMap<object, string[]>();

/** Remember notifications created inside the current request's transaction. */
export function queueAfterCommit(req: object, notificationIds: string[]) {
  if (notificationIds.length === 0) return;
  const list = afterCommit.get(req) ?? [];
  list.push(...notificationIds);
  afterCommit.set(req, list);
}

/** Call once the transaction has committed: hands the notifications to the queue. */
export async function flushAfterCommit(req: object) {
  const ids = afterCommit.get(req);
  afterCommit.delete(req);
  if (ids?.length) await enqueueDelivery(ids);
}

/** Call when the transaction failed: the rows were rolled back, so forget them. */
export function discardAfterCommit(req: object) {
  afterCommit.delete(req);
}
