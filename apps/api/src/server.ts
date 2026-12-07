import { createApp } from './app';
import { config } from './core/config';
import { logger } from './core/logger';
import { prisma } from './core/prisma';
import { closeQueues } from './core/queue';

const server = createApp().listen(config.PORT, () => {
  logger.info(`FitManager API listening on http://localhost:${config.PORT}`);
});

function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    void Promise.allSettled([closeQueues(), prisma.$disconnect()]).finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
