import { todayIn, type SessionDto } from '@fitmanager/shared';
import type { Request } from 'express';
import { audit } from '../../core/audit';
import type { AuthContext } from '../../core/auth';
import { config } from '../../core/config';
import { AppError, badRequest, forbidden, unauthorized } from '../../core/errors';
import { logger } from '../../core/logger';
import { prisma } from '../../core/prisma';
import { hashPassword, randomToken, sha256, verifyPassword } from '../../core/security';
import { createSession, revokeUserSessions } from '../../core/session';
import { passwordResetMail, sendMail } from '../../lib/mailer';

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;
const RESET_TOKEN_TTL_MS = 60 * 60_000;

export function webUrl(path: string): string {
  return `${config.WEB_ORIGIN[0]}${path}`;
}

export function toSessionDto(auth: AuthContext): SessionDto {
  return {
    user: auth.user,
    platformRole: auth.platformRole,
    tenant: auth.tenant ? { ...auth.tenant, today: todayIn(auth.tenant.timezone) } : null,
    role: auth.role,
    permissions: [...auth.permissions].sort(),
    branches: auth.branches,
    csrfToken: auth.csrfToken,
  };
}

/**
 * Picks the gym a user signs into: their oldest active membership in an active gym.
 * Platform admins with no gym membership get a platform-only session.
 */
async function resolveLoginContext(userId: string, platformRole: string | null) {
  const memberships = await prisma.tenantMembership.findMany({
    where: { userId },
    include: { tenant: true },
    orderBy: { createdAt: 'asc' },
  });
  const usable = memberships.find((m) => m.status === 'ACTIVE' && m.tenant.status === 'ACTIVE');
  if (usable) return { tenantId: usable.tenantId, membershipId: usable.id };
  if (platformRole) return { tenantId: null, membershipId: null };
  if (memberships.some((m) => m.status === 'ACTIVE' && m.tenant.status !== 'ACTIVE')) {
    throw forbidden('This gym account is not active. Contact FitManager support.', 'TENANT_INACTIVE');
  }
  throw forbidden('Your account has no active gym access', 'NO_ACCESS');
}

export async function login(req: Request, email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  const now = new Date();

  if (user?.lockedUntil && user.lockedUntil > now) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000);
    throw new AppError(
      429,
      'ACCOUNT_LOCKED',
      `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    );
  }

  const ok = await verifyPassword(user?.passwordHash, password);
  if (!user || !ok) {
    if (user) {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: lock ? 0 : failed,
          lockedUntil: lock ? new Date(now.getTime() + LOCKOUT_MINUTES * 60_000) : null,
        },
      });
      if (lock) logger.warn({ userId: user.id }, 'account locked after failed logins');
    }
    throw unauthorized('Incorrect email or password', 'INVALID_CREDENTIALS');
  }

  if (user.status !== 'ACTIVE') throw forbidden('This account has been disabled', 'ACCOUNT_DISABLED');

  const ctx = await resolveLoginContext(user.id, user.platformRole);
  await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
  });
  const { token, session } = await createSession({ userId: user.id, ...ctx }, req);
  await audit(req, {
    action: 'auth.login',
    entityType: 'User',
    entityId: user.id,
    tenantId: ctx.tenantId,
    actorUserId: user.id,
  });
  return { token, session };
}

export async function requestPasswordReset(req: Request, email: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  // Same response whether or not the account exists (no account enumeration).
  if (!user || user.status !== 'ACTIVE' || !user.passwordHash) return;

  const token = randomToken(32);
  await prisma.$transaction([
    prisma.authToken.updateMany({
      where: { userId: user.id, type: 'PASSWORD_RESET', usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.authToken.create({
      data: {
        type: 'PASSWORD_RESET',
        tokenHash: sha256(token),
        userId: user.id,
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      },
    }),
  ]);
  const result = await sendMail(
    passwordResetMail({ to: user.email, name: user.name, url: webUrl(`/reset-password/${token}`) }),
  );
  if (!result.sent) logger.warn({ userId: user.id, reason: result.reason }, 'password reset email not sent');
  await audit(req, {
    action: 'auth.password_reset_requested',
    entityType: 'User',
    entityId: user.id,
    tenantId: null,
    actorUserId: null,
    metadata: { emailSent: result.sent },
  });
}

async function findUsableToken(token: string, type: 'INVITE' | 'PASSWORD_RESET') {
  const record = await prisma.authToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!record || record.type !== type || record.usedAt || record.expiresAt <= new Date()) {
    throw badRequest(
      type === 'INVITE'
        ? 'This invitation link is invalid or has expired. Ask your gym owner to resend it.'
        : 'This reset link is invalid or has expired. Request a new one.',
    );
  }
  return record;
}

export async function resetPassword(req: Request, token: string, password: string) {
  const record = await findUsableToken(token, 'PASSWORD_RESET');
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    // Conditional update makes the token single-use even under concurrent requests.
    const claimed = await tx.authToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw badRequest('This reset link has already been used.');
    await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash, passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null },
    });
    await audit(
      req,
      { action: 'auth.password_reset', entityType: 'User', entityId: record.userId, tenantId: null, actorUserId: record.userId },
      tx,
    );
  });
  await revokeUserSessions(record.userId);
}

export async function getInvite(token: string) {
  const record = await findUsableToken(token, 'INVITE');
  const membership = record.membershipId
    ? await prisma.tenantMembership.findUnique({
        where: { id: record.membershipId },
        include: { tenant: true, user: true },
      })
    : null;
  if (!membership || membership.status !== 'INVITED') {
    throw badRequest('This invitation is no longer valid.');
  }
  return { record, membership };
}

export async function acceptInvite(req: Request, token: string, name: string, password: string) {
  const { record, membership } = await getInvite(token);
  if (membership.tenant.status !== 'ACTIVE') {
    throw forbidden('This gym account is not active.', 'TENANT_INACTIVE');
  }
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.authToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw badRequest('This invitation has already been used.');
    await tx.user.update({
      where: { id: membership.userId },
      data: { name, passwordHash, passwordChangedAt: new Date(), status: 'ACTIVE' },
    });
    await tx.tenantMembership.update({ where: { id: membership.id }, data: { status: 'ACTIVE' } });
    await audit(
      req,
      {
        action: membership.role === 'MEMBER' ? 'member.app_joined' : 'staff.invite_accepted',
        entityType: 'TenantMembership',
        entityId: membership.id,
        tenantId: membership.tenantId,
        actorUserId: membership.userId,
      },
      tx,
    );
  });
  return createSession(
    { userId: membership.userId, tenantId: membership.tenantId, membershipId: membership.id },
    req,
  );
}

export async function changePassword(req: Request, auth: AuthContext, current: string, next: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: auth.user.id } });
  if (!(await verifyPassword(user.passwordHash, current))) {
    throw badRequest('Current password is incorrect', { currentPassword: ['Current password is incorrect'] });
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(next), passwordChangedAt: new Date() },
  });
  await revokeUserSessions(user.id, auth.sessionId);
  await audit(req, { action: 'auth.password_changed', entityType: 'User', entityId: user.id });
}
