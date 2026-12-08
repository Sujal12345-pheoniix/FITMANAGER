import {
  canManageRole,
  startOfDayIn,
  startOfMonth,
  type StaffDetailDto,
  todayIn,
  type StaffDto,
  type StaffInviteInput,
  type StaffUpdateInput,
} from '@fitmanager/shared';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { audit } from '../../core/audit';
import type { TenantRequestContext } from '../../core/auth';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { prisma } from '../../core/prisma';
import { randomToken, sha256 } from '../../core/security';
import { revokeMembershipSessions } from '../../core/session';
import { inviteMail, sendMail } from '../../lib/mailer';
import { moneyOut } from '../../lib/db-values';
import { webUrl } from '../auth/auth.service';

export const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;

const staffInclude = {
  user: true,
  branches: { select: { branchId: true } },
} satisfies Prisma.TenantMembershipInclude;

type StaffRow = Prisma.TenantMembershipGetPayload<{ include: typeof staffInclude }>;

export function toStaffDto(m: StaffRow): StaffDto {
  return {
    membershipId: m.id,
    userId: m.userId,
    name: m.user.name,
    email: m.user.email,
    role: m.role,
    status: m.status,
    branchIds: m.branches.map((b) => b.branchId).sort(),
    lastLoginAt: m.user.lastLoginAt?.toISOString() ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

export async function listStaff(ctx: TenantRequestContext) {
  const rows = await ctx.db.tenantMembership.findMany({
    where: { role: { not: 'MEMBER' } },
    include: staffInclude,
    orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(toStaffDto);
}

/** Ensures every branch id exists in this tenant and is active. */
async function assertBranches(ctx: TenantRequestContext, branchIds: string[]) {
  const unique = [...new Set(branchIds)];
  const found = await ctx.db.branch.count({ where: { id: { in: unique }, isActive: true } });
  if (found !== unique.length) {
    throw badRequest('One or more branches are invalid or inactive', {
      branchIds: ['Choose active branches of this gym'],
    });
  }
  return unique;
}

export async function issueInviteToken(
  tx: Prisma.TransactionClient,
  userId: string,
  membershipId: string,
): Promise<string> {
  await tx.authToken.updateMany({
    where: { membershipId, type: 'INVITE', usedAt: null },
    data: { usedAt: new Date() },
  });
  const token = randomToken(32);
  await tx.authToken.create({
    data: {
      type: 'INVITE',
      tokenHash: sha256(token),
      userId,
      membershipId,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    },
  });
  return token;
}

async function deliverInvite(ctx: TenantRequestContext, row: StaffRow, token: string) {
  const inviteUrl = webUrl(`/invite/${token}`);
  const mail = await sendMail(
    inviteMail({
      to: row.user.email,
      name: row.user.name,
      gymName: ctx.auth.tenant.name,
      role: row.role,
      url: inviteUrl,
    }),
  );
  // The link goes back to the owner, so they can share it directly (e.g. on WhatsApp)
  // when email is not configured or fails.
  return { staff: toStaffDto(row), inviteUrl, emailSent: mail.sent };
}

export async function inviteStaff(req: Request, ctx: TenantRequestContext, input: StaffInviteInput) {
  if (!canManageRole(ctx.auth.role, input.role)) throw forbidden();
  const branchIds = await assertBranches(ctx, input.branchIds);

  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    include: { memberships: { where: { tenantId: ctx.tenantId } } },
  });
  if (existing?.memberships.length) {
    throw conflict('This person is already on your team', 'STAFF_EXISTS', { email: ['Already on your team'] });
  }
  if (existing) {
    // Known limitation (Phase 1): one login cannot yet belong to several gyms.
    throw conflict('This email already has a FitManager account at another gym', 'EMAIL_IN_USE', {
      email: ['Already registered with another gym'],
    });
  }

  const { row, token } = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { email: input.email, name: input.name } });
    const created = await tx.tenantMembership.create({
      data: {
        tenantId: ctx.tenantId,
        userId: user.id,
        role: input.role,
        status: 'INVITED',
        invitedById: ctx.auth.user.id,
      },
    });
    await tx.membershipBranch.createMany({
      data: branchIds.map((branchId) => ({ tenantId: ctx.tenantId, membershipId: created.id, branchId })),
    });
    const membership = await tx.tenantMembership.findUniqueOrThrow({
      where: { id: created.id },
      include: staffInclude,
    });
    const token = await issueInviteToken(tx, user.id, membership.id);
    await audit(
      req,
      {
        action: 'staff.invited',
        entityType: 'TenantMembership',
        entityId: membership.id,
        metadata: { email: input.email, role: input.role, branchIds },
      },
      tx,
    );
    return { row: membership, token };
  });

  return deliverInvite(ctx, row, token);
}

async function loadManageable(ctx: TenantRequestContext, membershipId: string) {
  const row = await ctx.db.tenantMembership.findUnique({
    where: { id: membershipId },
    include: staffInclude,
  });
  if (!row || row.role === 'MEMBER') throw notFound('Staff member');
  if (!canManageRole(ctx.auth.role, row.role)) {
    throw forbidden('You cannot change this account', 'ROLE_NOT_MANAGEABLE');
  }
  return row;
}

export async function updateStaff(
  req: Request,
  ctx: TenantRequestContext,
  membershipId: string,
  input: StaffUpdateInput,
) {
  const before = await loadManageable(ctx, membershipId);
  if (input.role && !canManageRole(ctx.auth.role, input.role)) throw forbidden();
  const branchIds = input.branchIds ? await assertBranches(ctx, input.branchIds) : undefined;

  let status = before.status;
  if (input.status === 'DISABLED') status = 'DISABLED';
  if (input.status === 'ACTIVE' && before.status === 'DISABLED') {
    // Re-enabling someone who never accepted their invite puts them back to INVITED.
    status = before.user.passwordHash ? 'ACTIVE' : 'INVITED';
  }

  const after = await prisma.$transaction(async (tx) => {
    if (branchIds) {
      await tx.membershipBranch.deleteMany({ where: { tenantId: ctx.tenantId, membershipId } });
      await tx.membershipBranch.createMany({
        data: branchIds.map((branchId) => ({ tenantId: ctx.tenantId, membershipId, branchId })),
      });
    }
    const updated = await tx.tenantMembership.update({
      where: { tenantId_id: { tenantId: ctx.tenantId, id: membershipId } },
      data: { ...(input.role && { role: input.role }), status },
      include: staffInclude,
    });
    await audit(
      req,
      {
        action: 'staff.updated',
        entityType: 'TenantMembership',
        entityId: membershipId,
        metadata: {
          before: { role: before.role, status: before.status, branchIds: toStaffDto(before).branchIds },
          after: { role: updated.role, status: updated.status, branchIds: toStaffDto(updated).branchIds },
        },
      },
      tx,
    );
    return updated;
  });

  // Any change to role, scope or status takes effect immediately: sign the person out.
  if (input.role || branchIds || status !== before.status) {
    await revokeMembershipSessions(membershipId);
  }
  return toStaffDto(after);
}

export async function resendInvite(req: Request, ctx: TenantRequestContext, membershipId: string) {
  const row = await loadManageable(ctx, membershipId);
  if (row.status !== 'INVITED') throw badRequest('This person has already accepted their invitation');
  const token = await prisma.$transaction(async (tx) => {
    const t = await issueInviteToken(tx, row.userId, row.id);
    await audit(req, { action: 'staff.invite_resent', entityType: 'TenantMembership', entityId: row.id }, tx);
    return t;
  });
  return deliverInvite(ctx, row, token);
}

/** A team member's page: what they did this month, their sessions and recent activity. */
export async function staffDetail(ctx: TenantRequestContext, membershipId: string): Promise<StaffDetailDto> {
  const row = await ctx.db.tenantMembership.findUnique({ where: { id: membershipId }, include: staffInclude });
  if (!row || row.role === 'MEMBER') throw notFound('Staff member');
  const userId = row.userId;
  const tz = ctx.auth.tenant.timezone;
  const since = startOfDayIn(startOfMonth(todayIn(tz)), tz);
  const now = new Date();
  const canSeeMoney = ctx.auth.permissions.has('finance.view');
  const [members, sold, payments, checkIns, sessions, trainer, activity] = await Promise.all([
    ctx.db.member.count({ where: { createdById: userId, createdAt: { gte: since } } }),
    ctx.db.subscription.count({ where: { soldById: userId, createdAt: { gte: since } } }),
    ctx.db.payment.aggregate({ where: { recordedById: userId, createdAt: { gte: since } }, _count: { _all: true }, _sum: { amount: true } }),
    ctx.db.checkIn.count({ where: { recordedById: userId, createdAt: { gte: since } } }),
    prisma.session.count({ where: { membershipId, revokedAt: null, expiresAt: { gt: now }, absoluteExpiresAt: { gt: now } } }),
    ctx.db.trainer.findFirst({ where: { userId }, select: { id: true, fullName: true } }),
    ctx.auth.permissions.has('audit.read')
      ? // AuditLog.tenantId is nullable, so it is scoped explicitly.
        prisma.auditLog.findMany({
          where: { tenantId: ctx.tenantId, actorUserId: userId },
          include: { actor: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
          take: 15,
        })
      : Promise.resolve(null),
  ]);
  return {
    ...toStaffDto(row),
    phone: row.user.phone,
    activeSessions: sessions,
    trainerProfile: trainer,
    thisMonth: {
      membersRegistered: members,
      membershipsSold: sold,
      paymentsRecorded: payments._count._all,
      amountCollected: canSeeMoney ? moneyOut(payments._sum.amount ?? 0) : null,
      checkInsRecorded: checkIns,
    },
    recentActivity:
      activity?.map((r) => ({
        id: r.id,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        actorName: r.actor?.name ?? null,
        at: r.createdAt.toISOString(),
        metadata: r.metadata,
      })) ?? null,
  };
}

/** Ends every session of this account at this gym (lost phone, shared laptop). */
export async function signOutEverywhere(req: Request, ctx: TenantRequestContext, membershipId: string) {
  await loadManageable(ctx, membershipId);
  const { count } = await revokeMembershipSessions(membershipId);
  await audit(req, { action: 'staff.signed_out', entityType: 'TenantMembership', entityId: membershipId, metadata: { sessions: count } });
  return { sessionsEnded: count };
}
