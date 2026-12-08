/**
 * Member app access, managed by staff from the member's page (Phase 5). A member's login is a
 * User with a TenantMembership of role MEMBER, linked from Member.userId. Invites reuse the
 * staff invite tokens: single-use, hashed, valid for 7 days.
 */
import type { AppInviteResultDto, MemberAppAccessDto } from '@fitmanager/shared';
import { Prisma, type Member } from '@prisma/client';
import { audit } from '../../core/audit';
import { badRequest, conflict, notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import { prisma } from '../../core/prisma';
import { revokeMembershipSessions } from '../../core/session';
import { tenantDb } from '../../core/tenant-db';
import { memberAppInviteMail, sendMail } from '../../lib/mailer';
import { webUrl } from '../auth/auth.service';
import { assertMemberVisible, type OpContext } from '../billing/billing.service';
import { issueInviteToken } from '../staff/staff.service';

type Db = TenantTx;

export async function appAccessFor(db: Db, member: Pick<Member, 'userId'>): Promise<MemberAppAccessDto> {
  if (!member.userId) return { status: 'NONE', email: null, lastLoginAt: null };
  const m = await db.tenantMembership.findFirst({
    where: { userId: member.userId, role: 'MEMBER' },
    select: { status: true, user: { select: { email: true, lastLoginAt: true, status: true } } },
  });
  if (!m) return { status: 'NONE', email: null, lastLoginAt: null };
  const status = m.status === 'DISABLED' || m.user.status !== 'ACTIVE' ? 'DISABLED' : m.status === 'INVITED' ? 'INVITED' : 'ACTIVE';
  return { status, email: m.user.email, lastLoginAt: m.user.lastLoginAt?.toISOString() ?? null };
}

async function loadMember(db: Db, ctx: OpContext, memberId: string) {
  const member = await db.member.findUnique({ where: { id: memberId } });
  if (!member) throw notFound('Member');
  assertMemberVisible(ctx, member);
  return member;
}

function emailTaken(): never {
  throw conflict('This email already has a FitManager login (staff, or a member at another gym)', 'EMAIL_IN_USE', {
    email: ['Already used by another FitManager login'],
  });
}

/** Sends (or re-sends) the member's app invite. Returns the link so staff can share it themselves. */
export async function inviteMemberToApp(ctx: OpContext, memberId: string): Promise<AppInviteResultDto> {
  const db = tenantDb(ctx.tenantId);
  const member = await loadMember(db, ctx, memberId);
  if (member.archivedAt) throw badRequest('Restore this member before inviting them to the app');
  if (!member.email) {
    throw badRequest('Add the member’s email address first: the invite is sent by email', { email: ['Needed for the member app'] });
  }
  const email = member.email.toLowerCase();

  let token: string;
  try {
    token = await prisma.$transaction(async (tx) => {
      if (member.userId) {
        const m = await tx.tenantMembership.findFirst({
          where: { tenantId: ctx.tenantId, userId: member.userId, role: 'MEMBER' },
          include: { user: true },
        });
        if (!m) throw conflict('This member’s app login is linked to something else. Contact support.', 'APP_LINK_INVALID');
        if (m.status === 'ACTIVE') throw conflict('This member already uses the app', 'APP_ALREADY_ACTIVE');
        if (m.status === 'DISABLED') throw conflict('App access is switched off. Switch it back on instead.', 'APP_DISABLED');
        // Still invited: the email may have been corrected since the first invite.
        if (m.user.email !== email) {
          const other = await tx.user.findUnique({ where: { email } });
          if (other && other.id !== m.userId) emailTaken();
          await tx.user.update({ where: { id: m.userId }, data: { email, name: member.fullName } });
        }
        const t = await issueInviteToken(tx, m.userId, m.id);
        await audit(ctx.req, { action: 'member.app_invite_resent', entityType: 'Member', entityId: member.id, tenantId: ctx.tenantId }, tx);
        return t;
      }

      if (await tx.user.findUnique({ where: { email } })) emailTaken();
      const user = await tx.user.create({ data: { email, name: member.fullName } });
      const membership = await tx.tenantMembership.create({
        data: { tenantId: ctx.tenantId, userId: user.id, role: 'MEMBER', status: 'INVITED', invitedById: ctx.userId },
      });
      const linked = await tx.member.updateMany({
        where: { id: member.id, tenantId: ctx.tenantId, userId: null },
        data: { userId: user.id },
      });
      if (linked.count !== 1) throw conflict('Someone else just invited this member. Refresh the page.', 'APP_INVITE_RACE');
      const t = await issueInviteToken(tx, user.id, membership.id);
      await audit(
        ctx.req,
        { action: 'member.app_invited', entityType: 'Member', entityId: member.id, tenantId: ctx.tenantId, metadata: { email } },
        tx,
      );
      return t;
    });
  } catch (err) {
    // Two invites at once (same email or member): the database refuses the second.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') emailTaken();
    throw err;
  }

  const inviteUrl = webUrl(`/invite/${token}`);
  const tenant = ctx.auth.tenant;
  const mail = await sendMail(memberAppInviteMail({ to: email, name: member.fullName, gymName: tenant.name, url: inviteUrl }));
  const fresh = await db.member.findUniqueOrThrow({ where: { id: member.id }, select: { userId: true } });
  return { access: await appAccessFor(db, fresh), inviteUrl, emailSent: mail.sent };
}

/** Switches the member's app login off (signing them out everywhere) or back on. */
export async function setAppAccess(tx: Db, ctx: OpContext, memberId: string, enabled: boolean, reason: string) {
  const member = await loadMember(tx, ctx, memberId);
  if (!member.userId) throw badRequest('This member has not been invited to the app');
  const m = await tx.tenantMembership.findFirst({
    where: { userId: member.userId, role: 'MEMBER' },
    include: { user: { select: { passwordHash: true } } },
  });
  if (!m) throw badRequest('This member has not been invited to the app');
  if (enabled) {
    if (m.status !== 'DISABLED') return appAccessFor(tx, member);
    // Someone who never finished signing up goes back to "invited".
    await tx.tenantMembership.update({ where: { id: m.id }, data: { status: m.user.passwordHash ? 'ACTIVE' : 'INVITED' } });
  } else {
    if (m.status === 'DISABLED') return appAccessFor(tx, member);
    await tx.tenantMembership.update({ where: { id: m.id }, data: { status: 'DISABLED' } });
    await tx.pushSubscription.deleteMany({ where: { userId: member.userId } });
    await revokeMembershipSessions(m.id);
  }
  await audit(
    ctx.req,
    { action: enabled ? 'member.app_enabled' : 'member.app_disabled', entityType: 'Member', entityId: member.id, metadata: { reason } },
    tx,
  );
  return appAccessFor(tx, member);
}
