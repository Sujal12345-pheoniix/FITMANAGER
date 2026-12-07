import { pino } from 'pino';
import { config, isProduction, isTest } from './config';

/** Paths that must never reach logs (ADR-13). */
const REDACT = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.passwordHash',
  '*.token',
  '*.tokenHash',
];

export const logger = pino({
  level: isTest ? 'silent' : config.LOG_LEVEL,
  redact: { paths: REDACT, censor: '[redacted]' },
  ...(isProduction || isTest
    ? {}
    : { transport: { target: 'pino-pretty', options: { colorize: true, ignore: 'pid,hostname' } } }),
});
