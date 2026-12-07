/**
 * Server-side sessions (ADR-04). The browser holds an opaque random token in an httpOnly
 * cookie. Only its SHA-256 hash is stored, so a database leak does not expose live sessions.
 */
import type { Request, Response } from 'express';
import { config, isProduction } from './config';
import { prisma } from './prisma';
import { randomToken, sha256 } from './security';

export const SESSION_COOKIE = isProduction ? '__Host-fm_session' : 'fm_session';

const HOUR = 3_600_000;
/** Refresh the sliding expiry at most this often, to avoid a write on every request. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export interface NewSessionInput {
  userId: string;
  tenantId: string | null;
  membershipId: string | null;
}

export async function createSession(input: NewSessionInput, req: Request) {
  const token = randomToken(32);
  const now = Date.now();
  const session = await prisma.session.create({
    data: {
      tokenHash: sha256(token),
      userId: input.userId,
      tenantId: input.tenantId,
      membershipId: input.membershipId,
      ip: req.ip ?? null,
      userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
      expiresAt: new Date(now + config.SESSION_IDLE_HOURS * HOUR),
      absoluteExpiresAt: new Date(now + config.SESSION_MAX_DAYS * 24 * HOUR),
    },
  });
  return { token, session };
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/' });
}

export function readSessionToken(req: Request): string | undefined {
  const raw = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
  return typeof raw === 'string' && raw.length >= 20 && raw.length <= 200 ? raw : undefined;
}

export async function findLiveSession(token: string) {
  const session = await prisma.session.findUnique({
    where: { tokenHash: sha256(token) },
    include: {
      user: true,
      tenant: true,
      membership: { include: { branches: { include: { branch: true } } } },
    },
  });
  if (!session || session.revokedAt) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now || session.absoluteExpiresAt.getTime() <= now) return null;
  return session;
}

export type LiveSession = NonNullable<Awaited<ReturnType<typeof findLiveSession>>>;

/** Extends the idle expiry (never past the absolute limit). Returns the new expiry when changed. */
export async function touchSession(session: LiveSession): Promise<Date | null> {
  const now = Date.now();
  if (now - session.lastSeenAt.getTime() < TOUCH_INTERVAL_MS) return null;
  const expiresAt = new Date(
    Math.min(now + config.SESSION_IDLE_HOURS * HOUR, session.absoluteExpiresAt.getTime()),
  );
  await prisma.session.update({
    where: { id: session.id },
    data: { lastSeenAt: new Date(now), expiresAt },
  });
  return expiresAt;
}

export function revokeSession(id: string) {
  return prisma.session.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export function revokeUserSessions(userId: string, exceptSessionId?: string) {
  return prisma.session.updateMany({
    where: { userId, revokedAt: null, ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}) },
    data: { revokedAt: new Date() },
  });
}

export function revokeMembershipSessions(membershipId: string) {
  return prisma.session.updateMany({
    where: { membershipId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
