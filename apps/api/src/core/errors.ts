import { Prisma } from '@prisma/client';
import type { ApiErrorBody } from '@fitmanager/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger';
import { TenantScopeViolation } from './tenant-db';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, fields?: Record<string, string[]>) =>
  new AppError(400, 'BAD_REQUEST', message, fields);
export const unauthorized = (message = 'Please sign in to continue', code = 'UNAUTHENTICATED') =>
  new AppError(401, code, message);
export const forbidden = (message = 'You do not have permission to do this', code = 'FORBIDDEN') =>
  new AppError(403, code, message);
export const notFound = (what = 'Resource') => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const conflict = (message: string, code = 'CONFLICT', fields?: Record<string, string[]>) =>
  new AppError(409, code, message, fields);

function zodFields(err: ZodError): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of err.issues) {
    const key = issue.path.join('.') || '_';
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}

/**
 * Maps violations of the hand-written database constraints (see the core_operations
 * migration) to clear API errors. They are the last line of defence behind the service checks.
 */
const CONSTRAINT_ERRORS: [string, () => AppError][] = [
  [
    'Subscription_no_overlap',
    () =>
      conflict(
        'This member already has a membership covering some of these dates',
        'SUBSCRIPTION_OVERLAP',
        { startDate: ['Overlaps an existing membership'] },
      ),
  ],
  [
    'Member_tenantId_phone_live_key',
    () => conflict('Another member already uses this phone number', 'PHONE_IN_USE', { phone: ['Already in use'] }),
  ],
  ['CheckIn_one_open_per_member', () => conflict('This member is already checked in', 'ALREADY_CHECKED_IN')],
  [
    'TrainerAssignment_one_open_per_member',
    () => conflict('This member already has a trainer. End that assignment first.', 'TRAINER_ALREADY_ASSIGNED'),
  ],
  [
    'TrainerPayout_one_live_per_month',
    () => conflict('Pay for this month is already recorded. Void it first to record it again.', 'PAYOUT_EXISTS'),
  ],
  ['_check', () => conflict('This change would leave the records inconsistent', 'INTEGRITY_CONFLICT')],
];

export function dbConstraintError(err: unknown): AppError | null {
  if (
    !(err instanceof Prisma.PrismaClientKnownRequestError) &&
    !(err instanceof Prisma.PrismaClientUnknownRequestError)
  ) {
    return null;
  }
  const text = `${err.message} ${JSON.stringify((err as { meta?: unknown }).meta ?? {})}`;
  for (const [name, make] of CONSTRAINT_ERRORS) {
    if (text.includes(name)) return make();
  }
  return null;
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`));
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = String(req.id ?? '');
  let status = 500;
  let body: ApiErrorBody['error'] = {
    code: 'INTERNAL_ERROR',
    message: 'Something went wrong. Please try again.',
  };

  const dbErr = dbConstraintError(err);
  if (dbErr) err = dbErr;

  if (err instanceof AppError) {
    status = err.status;
    body = { code: err.code, message: err.message, ...(err.fields ? { fields: err.fields } : {}) };
  } else if (err instanceof ZodError) {
    status = 400;
    body = { code: 'VALIDATION_ERROR', message: 'Please check the highlighted fields', fields: zodFields(err) };
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    status = 409;
    body = { code: 'CONFLICT', message: 'A record with these details already exists' };
  } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') {
    status = 404;
    body = { code: 'NOT_FOUND', message: 'Resource not found' };
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    body = { code: 'INVALID_JSON', message: 'Request body is not valid JSON' };
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    body = { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' };
  } else if (err instanceof TenantScopeViolation) {
    logger.error({ err, requestId }, 'tenant scope violation');
  } else {
    logger.error({ err, requestId }, 'unhandled error');
  }

  if (status >= 500) req.log?.error({ err }, 'request failed');
  res.status(status).json({ error: { ...body, requestId } } satisfies ApiErrorBody);
};
