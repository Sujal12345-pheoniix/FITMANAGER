/**
 * The background worker (a separate process from the API): message delivery, the daily reminder
 * scan, the outbox sweeper and member imports. Run one or more; the database claims make it safe.
 */
import { type Job, Worker } from 'bullmq';
import { config } from './core/config';
import { logger } from './core/logger';
import { prisma } from './core/prisma';
import { closeQueues, DELIVERY_ATTEMPTS, enqueueDelivery, enqueueImport, getQueue, QUEUES, redisConnection } from './core/queue';
import { closeStaleVisits } from './modules/attendance/attendance.service';
import { findStrandedImports, processImportJob } from './modules/members/import';
import { deliverNotification, findStrandedNotifications } from './modules/messaging/deliver';
import { channelStatus } from './modules/messaging/providers';
import { runDueReminders } from './modules/messaging/reminders';

const connection = redisConnection();
if (!connection) {
  logger.fatal('REDIS_URL is not set: the worker needs Redis');
  process.exit(1);
}

/** A row untouched for this long is treated as lost and queued again. */
const STRANDED_AFTER_MS = 2 * 60 * 1000;

const delivery = new Worker<{ notificationId: string }>(
  QUEUES.delivery,
  async (job: Job<{ notificationId: string }>) => {
    const finalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? DELIVERY_ATTEMPTS);
    const result = await deliverNotification(job.data.notificationId, { finalAttempt });
    // Throwing hands the job back to BullMQ, which retries it after the backoff.
    if (result.outcome === 'retry') throw new Error(result.reason);
    return result;
  },
  { connection, concurrency: 10 },
);

async function sweep() {
  const notifications = await findStrandedNotifications(STRANDED_AFTER_MS);
  if (notifications.length) {
    // Job IDs are per notification, so anything still waiting in the queue is not added twice.
    await enqueueDelivery(notifications);
    logger.info({ count: notifications.length }, 're-queued waiting notifications');
  }
  for (const id of await findStrandedImports(STRANDED_AFTER_MS)) await enqueueImport(id);
}

const scheduler = new Worker(
  QUEUES.scheduler,
  async (job) => {
    if (job.name === 'reminders') {
      const results = await runDueReminders(enqueueDelivery);
      if (results.length) logger.info({ results }, 'daily reminders');
      return results;
    }
    if (job.name === 'sweep') return sweep();
    if (job.name === 'close-visits') {
      const closed = await closeStaleVisits();
      if (closed) logger.info({ closed }, 'closed visits left open');
      return closed;
    }
    logger.warn({ name: job.name }, 'unknown scheduler job');
  },
  { connection, concurrency: 1 },
);

const imports = new Worker<{ importJobId: string }>(
  QUEUES.imports,
  async (job: Job<{ importJobId: string }>) => processImportJob(job.data.importJobId),
  { connection, concurrency: 1 },
);

for (const w of [delivery, scheduler, imports]) {
  w.on('failed', (job, err) => {
    if (w === delivery && job && job.attemptsMade < (job.opts.attempts ?? 1)) return; // retry scheduled
    logger.warn({ queue: w.name, jobId: job?.id, err: err.message }, 'job failed');
  });
  w.on('error', (err) => logger.error({ queue: w.name, err: err.message }, 'worker error'));
}

async function start() {
  const q = getQueue(QUEUES.scheduler)!;
  // Upserting keeps one schedule each, however many workers start.
  await q.upsertJobScheduler('reminders', { every: 15 * 60 * 1000 }, { name: 'reminders' });
  await q.upsertJobScheduler('sweep', { every: 60 * 1000 }, { name: 'sweep' });
  await q.upsertJobScheduler('close-visits', { every: 5 * 60 * 1000 }, { name: 'close-visits' });
  const channels = channelStatus();
  logger.info(
    { env: config.NODE_ENV, simulate: config.MESSAGING_SIMULATE, channels },
    'FitManager worker started (delivery, scheduler, imports)',
  );
  // Catch up at once instead of waiting for the first tick.
  await sweep().catch((err) => logger.error({ err }, 'initial sweep failed'));
  await runDueReminders(enqueueDelivery).catch((err) => logger.error({ err }, 'initial reminder scan failed'));
}

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'worker shutting down');
  setTimeout(() => process.exit(1), 20_000).unref();
  // close() waits for jobs in progress to finish.
  await Promise.allSettled([delivery.close(), scheduler.close(), imports.close()]);
  await closeQueues();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

start().catch((err) => {
  logger.fatal({ err }, 'worker failed to start');
  process.exit(1);
});
