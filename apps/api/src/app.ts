import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { csrfProtection, loadSession } from './core/auth';
import { config, isTest } from './core/config';
import { AppError, errorHandler, notFoundHandler } from './core/errors';
import { logger } from './core/logger';
import { attendanceRouter } from './modules/attendance/attendance.routes';
import { auditRouter } from './modules/audit/audit.routes';
import { authRouter } from './modules/auth/auth.routes';
import { branchesRouter } from './modules/branches/branches.routes';
import { dashboardRouter } from './modules/dashboard/dashboard.routes';
import { expensesRouter } from './modules/expenses/expenses.routes';
import { healthRouter } from './modules/health/health.routes';
import { importsRouter } from './modules/members/imports.routes';
import { membersRouter } from './modules/members/members.routes';
import { messagingRouter } from './modules/messaging/messaging.routes';
import { webhooksRouter } from './modules/messaging/webhooks.routes';
import { paymentsRouter } from './modules/payments/payments.routes';
import { plansRouter } from './modules/plans/plans.routes';
import { subscriptionsRouter } from './modules/subscriptions/subscriptions.routes';
import { staffRouter } from './modules/staff/staff.routes';
import { tenantRouter } from './modules/tenant/tenant.routes';
import { trainersRouter } from './modules/trainers/trainers.routes';
import { portalRouter } from './modules/portal/portal.routes';
import { requestsRouter } from './modules/portal/requests.routes';

const REQUEST_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

export function createApp() {
  const app = express();
  app.set('trust proxy', config.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_RE.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
    }),
  );
  app.use(helmet());
  // Provider webhooks read the raw body to check its signature, so they come before the JSON parser.
  app.use('/webhooks', webhooksRouter);
  app.use(cors({ origin: config.WEB_ORIGIN, credentials: true }));
  // CSV uploads are larger than ordinary requests.
  app.use('/api/v1/member-imports', express.json({ limit: '3mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/health', healthRouter);

  const api = express.Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: () => isTest,
      handler: (_req, _res, next) => next(new AppError(429, 'RATE_LIMITED', 'Too many requests')),
    }),
  );
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(loadSession);
  api.use(csrfProtection);
  api.use('/auth', authRouter);
  api.use('/tenant', tenantRouter);
  api.use('/branches', branchesRouter);
  api.use('/staff', staffRouter);
  api.use('/audit-logs', auditRouter);
  api.use('/plans', plansRouter);
  api.use('/members', membersRouter);
  api.use('/subscriptions', subscriptionsRouter);
  api.use('/payments', paymentsRouter);
  api.use('/dashboard', dashboardRouter);
  api.use('/messaging', messagingRouter);
  api.use('/member-imports', importsRouter);
  api.use('/attendance', attendanceRouter);
  api.use('/trainers', trainersRouter);
  api.use('/expenses', expensesRouter);
  api.use('/me', portalRouter);
  api.use('/requests', requestsRouter);

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
