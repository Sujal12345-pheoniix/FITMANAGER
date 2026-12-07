/**
 * Request authentication, CSRF protection and permission guards (ADR-04, ADR-05).
 */
import {
  hasAllBranchAccess,
  permissionsForRole,
  type Permission,
  type PlatformRole,
  type TenantRole,
} from '@fitmanager/shared';
import type { Request, RequestHandler } from 'express';
import { config } from './config';
import { AppError, forbidden, unauthorized } from './errors';
import { prisma } from './prisma';
import { hmac, safeEqual } from './security';
import {
  clearSessionCookie,
  findLiveSession,
  readSessionToken,
  setSessionCookie,
  touchSession,
  type LiveSession,
} from './session';
import { tenantDb, type TenantDb } from './tenant-db';

export interface AuthTenant {
  id: string;
  name: string;
  slug: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  timezone: string;
  currency: string;
  contactPhone: string | null;
  contactEmail: string | null;
  expiringSoonDays: number;
  autoCheckoutHours: number;
}

export interface AuthContext {
  sessionId: string;
  user: { id: string; name: string; email: string };
  platformRole: PlatformRole | null;
  tenant: AuthTenant | null;
  membershipId: string | null;
  role: TenantRole | null;
  permissions: ReadonlySet<Permission>;
  /** Branches this user may access. For OWNER: every active branch. */
  branches: { id: string; name: string; code: string }[];
  csrfToken: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

/** The CSRF token is bound to the session, so it cannot be planted from another session. */
export function csrfTokenFor(sessionId: string): string {
  return hmac(`csrf:${sessionId}`);
}

async function buildContext(s: LiveSession): Promise<AuthContext | null> {
  if (s.user.status !== 'ACTIVE') return null;

  let tenant: AuthTenant | null = null;
  let role: TenantRole | null = null;
  let branches: AuthContext['branches'] = [];

  if (s.tenantId) {
    // A tenant-bound session needs an active tenant and an active membership.
    if (!s.tenant || s.tenant.status !== 'ACTIVE') return null;
    if (!s.membership || s.membership.status !== 'ACTIVE' || s.membership.tenantId !== s.tenantId) {
      return null;
    }
    tenant = {
      id: s.tenant.id,
      name: s.tenant.name,
      slug: s.tenant.slug,
      status: s.tenant.status,
      timezone: s.tenant.timezone,
      currency: s.tenant.currency,
      contactPhone: s.tenant.contactPhone,
      contactEmail: s.tenant.contactEmail,
      expiringSoonDays: s.tenant.expiringSoonDays,
      autoCheckoutHours: s.tenant.autoCheckoutHours,
    };
    role = s.membership.role;
    if (hasAllBranchAccess(role)) {
      branches = await prisma.branch.findMany({
        where: { tenantId: s.tenantId, isActive: true },
        select: { id: true, name: true, code: true },
        orderBy: { name: 'asc' },
      });
    } else {
      branches = s.membership.branches
        .map((mb) => mb.branch)
        .filter((b) => b.isActive)
        .map(({ id, name, code }) => ({ id, name, code }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
  } else if (!s.user.platformRole) {
    return null;
  }

  return {
    sessionId: s.id,
    user: { id: s.user.id, name: s.user.name, email: s.user.email },
    platformRole: s.user.platformRole,
    tenant,
    membershipId: s.membershipId,
    role,
    permissions: new Set(role ? permissionsForRole(role) : []),
    branches,
    csrfToken: csrfTokenFor(s.id),
  };
}

/** Resolves the auth context for a freshly issued session token (used right after login). */
export async function authContextForToken(token: string): Promise<AuthContext | null> {
  const session = await findLiveSession(token);
  return session ? buildContext(session) : null;
}

/** Attaches `req.auth` when the request carries a valid session cookie. Never rejects. */
export const loadSession: RequestHandler = async (req, res, next) => {
  const token = readSessionToken(req);
  if (!token) return next();
  const session = await findLiveSession(token);
  const ctx = session ? await buildContext(session) : null;
  if (!session || !ctx) {
    clearSessionCookie(res);
    return next();
  }
  const newExpiry = await touchSession(session);
  if (newExpiry) setSessionCookie(res, token, newExpiry);
  req.auth = ctx;
  next();
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cross-site request protection for state-changing requests:
 *  1. A browser-sent Origin must be on the allowlist.
 *  2. Authenticated requests must echo the session's CSRF token in X-CSRF-Token.
 */
export const csrfProtection: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('origin');
  if (origin && !config.WEB_ORIGIN.includes(origin.replace(/\/$/, ''))) {
    return next(forbidden('Cross-origin request blocked', 'ORIGIN_NOT_ALLOWED'));
  }
  if (req.auth) {
    const sent = req.get('x-csrf-token') ?? '';
    if (!safeEqual(sent, req.auth.csrfToken)) {
      return next(forbidden('Your session token is missing or stale. Refresh and try again.', 'CSRF_INVALID'));
    }
  }
  next();
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  next(req.auth ? undefined : unauthorized());
};

export function requirePermission(...permissions: Permission[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(unauthorized());
    if (!req.auth.tenant) return next(forbidden('This action requires a gym account'));
    const missing = permissions.find((p) => !req.auth!.permissions.has(p));
    next(missing ? forbidden() : undefined);
  };
}

export interface TenantRequestContext {
  auth: AuthContext & { tenant: AuthTenant; role: TenantRole; membershipId: string };
  tenantId: string;
  db: TenantDb;
}

/** Tenant context for a handler behind `requirePermission`. */
export function tenantContext(req: Request): TenantRequestContext {
  const auth = req.auth;
  if (!auth?.tenant || !auth.role || !auth.membershipId) {
    throw new AppError(403, 'FORBIDDEN', 'This action requires a gym account');
  }
  return {
    auth: auth as TenantRequestContext['auth'],
    tenantId: auth.tenant.id,
    db: tenantDb(auth.tenant.id),
  };
}

/** Whether the user may act on `branchId`. */
export function canAccessBranch(auth: AuthContext, branchId: string): boolean {
  return auth.branches.some((b) => b.id === branchId);
}
