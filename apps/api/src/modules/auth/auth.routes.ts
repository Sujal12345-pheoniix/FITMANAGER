import {
  acceptInviteSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
} from '@fitmanager/shared';
import { Router, type Request, type Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { audit } from '../../core/audit';
import { authContextForToken, requireAuth } from '../../core/auth';
import { isTest } from '../../core/config';
import { AppError } from '../../core/errors';
import { clearSessionCookie, revokeSession, setSessionCookie } from '../../core/session';
import * as service from './auth.service';

export const authRouter = Router();

/** Per IP + email: slows credential stuffing without locking out a whole office IP. */
const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${String((req.body as { email?: unknown })?.email ?? '').toLowerCase()}`,
  handler: (_req, _res, next) =>
    next(new AppError(429, 'RATE_LIMITED', 'Too many sign-in attempts. Please wait and try again.')),
});

const tokenFlowLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => isTest,
  handler: (_req, _res, next) =>
    next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait and try again.')),
});

async function respondWithSession(res: Response, token: string, expiresAt: Date) {
  const ctx = await authContextForToken(token);
  if (!ctx) throw new AppError(500, 'SESSION_ERROR', 'Could not start a session');
  setSessionCookie(res, token, expiresAt);
  res.json(service.toSessionDto(ctx));
}

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const { token, session } = await service.login(req, email, password);
  await respondWithSession(res, token, session.expiresAt);
});

authRouter.get('/session', requireAuth, (req, res) => {
  res.json(service.toSessionDto(req.auth!));
});

authRouter.post('/logout', async (req: Request, res) => {
  if (req.auth) {
    await revokeSession(req.auth.sessionId);
    await audit(req, { action: 'auth.logout', entityType: 'User', entityId: req.auth.user.id });
  }
  clearSessionCookie(res);
  res.status(204).end();
});

authRouter.post('/password/forgot', tokenFlowLimiter, async (req, res) => {
  const { email } = forgotPasswordSchema.parse(req.body);
  await service.requestPasswordReset(req, email);
  res.status(202).json({ message: 'If an account exists for that email, a reset link is on its way.' });
});

authRouter.post('/password/reset', tokenFlowLimiter, async (req, res) => {
  const { token, password } = resetPasswordSchema.parse(req.body);
  await service.resetPassword(req, token, password);
  clearSessionCookie(res);
  res.status(204).end();
});

authRouter.post('/password/change', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  await service.changePassword(req, req.auth!, currentPassword, newPassword);
  res.status(204).end();
});

authRouter.get('/invite/:token', tokenFlowLimiter, async (req, res) => {
  const token = z.string().min(20).max(200).parse(req.params.token);
  const { membership } = await service.getInvite(token);
  res.json({
    email: membership.user.email,
    name: membership.user.name,
    role: membership.role,
    gymName: membership.tenant.name,
  });
});

authRouter.post('/invite/accept', tokenFlowLimiter, async (req, res) => {
  const { token, name, password } = acceptInviteSchema.parse(req.body);
  const { token: sessionToken, session } = await service.acceptInvite(req, token, name, password);
  await respondWithSession(res, sessionToken, session.expiresAt);
});
