/**
 * The member app (Phase 5). Every function here works for the signed-in member only: the member
 * is found from the session's user, never from an ID in the request, so one member can never
 * read or change another member's data. Staff-only details (notes, who recorded what, override
 * reasons, suspension reasons) are left out.
 */
import {
  addDays,
  APP_CODE_WINDOW_SECONDS,
  appCodeWindow,
  type AppNotificationDto,
  type AppNotificationListDto,
  checkEligibility,
  computeCharge,
  daysLeft,
  derivePaymentStatus,
  deriveSubscriptionStatus,
  type MemberCardCodeDto,
  type MemberHomeDto,
  type MemberPreferencesInput,
  type MemberProfileDto,
  type MemberTrainingDto,
  type MemberVisitsDto,
  minutesToTime,
  type PortalMembershipDto,
  type PortalPaymentDto,
  type PortalPlanDto,
  type PortalSessionDto,
  type PushSubscriptionInput,
  type RenewalRequestCreateInput,
  type RenewalRequestDto,
  startOfMonth,
  subtractMoney,
  type SupportMessageDto,
  type SupportTicketCreateInput,
  type SupportTicketDetailDto,
  type SupportTicketDto,
} from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { audit } from '../../core/audit';
import { config } from '../../core/config';
import { AppError, badRequest, conflict, forbidden, notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import { prisma } from '../../core/prisma';
import type { TenantDb } from '../../core/tenant-db';
import { fromDbDate, fromDbDateOrNull, moneyOut, toDbDate } from '../../lib/db-values';
import { pushAvailable } from '../../lib/push';
import { opContext, type OpContext } from '../billing/billing.service';
import { appCode, qrSvg } from '../attendance/card';

type Db = TenantDb | TenantTx;

export interface PortalContext extends OpContext {
  memberId: string;
}

/**
 * The member behind this session. A member login without a profile (unlinked by staff) or with
 * an archived profile gets nothing.
 */
export async function portalContext(req: Request, db: Db): Promise<PortalContext> {
  const ctx = opContext(req);
  if (ctx.auth.role !== 'MEMBER') throw forbidden('The member app is for members');
  const member = await db.member.findFirst({ where: { userId: ctx.userId }, select: { id: true, archivedAt: true } });
  if (!member) throw forbidden('Your member profile was not found. Please contact your gym.', 'NO_MEMBER_PROFILE');
  if (member.archivedAt) throw forbidden('Your membership at this gym is closed. Please contact your gym.', 'MEMBER_ARCHIVED');
  return { ...ctx, memberId: member.id };
}

const HOUR_MS = 3_600_000;

// ------------------------------------------------------------------------------ mapping

const portalSubscriptionInclude = {
  branch: { select: { name: true } },
  plan: { select: { branches: { select: { branchId: true } } } },
} satisfies Prisma.SubscriptionInclude;
type PortalSubscription = Prisma.SubscriptionGetPayload<{ include: typeof portalSubscriptionInclude }>;

function toPortalMembership(s: PortalSubscription, ctx: OpContext): PortalMembershipDto {
  const startDate = fromDbDate(s.startDate);
  const effectiveEndDate = fromDbDate(s.effectiveEndDate);
  const frozenFrom = fromDbDateOrNull(s.frozenFrom);
  const frozenUntil = fromDbDateOrNull(s.frozenUntil);
  const finalAmount = moneyOut(s.finalAmount);
  const amountPaid = moneyOut(s.amountPaid);
  return {
    id: s.id,
    planName: s.planName,
    branchName: s.branch.name,
    startDate,
    effectiveEndDate,
    status: deriveSubscriptionStatus(
      { state: s.state, startDate, endDate: effectiveEndDate, frozenFrom, frozenUntil },
      ctx.today,
      ctx.expiringSoonDays,
    ),
    daysLeft: daysLeft(effectiveEndDate, ctx.today),
    frozenFrom,
    frozenUntil,
    finalAmount,
    amountPaid,
    amountDue: moneyOut(s.amountDue),
    paymentStatus: derivePaymentStatus(subtractMoney(finalAmount, moneyOut(s.amountWaived)), amountPaid),
  };
}

export const renewalInclude = {
  plan: { select: { id: true, name: true, price: true } },
  member: { select: { id: true, fullName: true, memberCode: true, homeBranchId: true } },
  handledBy: { select: { name: true } },
} satisfies Prisma.RenewalRequestInclude;
export type RenewalRow = Prisma.RenewalRequestGetPayload<{ include: typeof renewalInclude }>;

/** Members do not see which staff member handled their request. */
export function toRenewalDto(r: RenewalRow, forMember = false): RenewalRequestDto {
  return {
    id: r.id,
    status: r.status,
    plan: { id: r.plan.id, name: r.plan.name, price: moneyOut(r.plan.price) },
    member: r.member,
    note: r.note,
    responseNote: r.responseNote,
    subscriptionId: r.subscriptionId,
    handledBy: forMember ? null : (r.handledBy?.name ?? null),
    handledAt: r.handledAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

export const ticketInclude = {
  member: { select: { id: true, fullName: true, memberCode: true, homeBranchId: true } },
  messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true } },
  _count: { select: { messages: true } },
} satisfies Prisma.SupportTicketInclude;
export type TicketRow = Prisma.SupportTicketGetPayload<{ include: typeof ticketInclude }>;

export function toTicketDto(t: TicketRow): SupportTicketDto {
  const last = t.messages[0]?.body ?? '';
  return {
    id: t.id,
    category: t.category,
    subject: t.subject,
    status: t.status,
    member: { id: t.member.id, fullName: t.member.fullName, memberCode: t.member.memberCode },
    awaitingReply: t.awaitingReply,
    preview: last.length > 140 ? `${last.slice(0, 139)}…` : last,
    messageCount: t._count.messages,
    lastMessageAt: t.lastMessageAt.toISOString(),
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
  };
}

/** Staff see who replied; members see the gym's name on staff replies. */
export async function ticketDetail(db: Db, ctx: OpContext, t: TicketRow, forMember: boolean): Promise<SupportTicketDetailDto> {
  const messages = await db.supportMessage.findMany({
    where: { ticketId: t.id },
    orderBy: { createdAt: 'asc' },
    take: 500,
    include: { author: { select: { name: true } } },
  });
  return {
    ...toTicketDto(t),
    messages: messages.map(
      (m): SupportMessageDto => ({
        id: m.id,
        fromMember: m.fromMember,
        authorName: m.fromMember
          ? t.member.fullName
          : forMember
            ? ctx.auth.tenant.name
            : (m.author?.name ?? ctx.auth.tenant.name),
        body: m.body,
        createdAt: m.createdAt.toISOString(),
      }),
    ),
  };
}

/** An app notification the member can see: built for the APP channel, due, and not skipped. */
function inboxWhere(pc: PortalContext): Prisma.NotificationWhereInput {
  return {
    memberId: pc.memberId,
    channel: 'APP',
    status: { notIn: ['SKIPPED', 'FAILED'] },
    scheduledFor: { lte: new Date() },
  };
}

// ------------------------------------------------------------------------------ home

export async function memberHome(db: Db, pc: PortalContext): Promise<MemberHomeDto> {
  const staleBefore = new Date(Date.now() - pc.auth.tenant.autoCheckoutHours * HOUR_MS);
  const [m, subs, open, visitsThisMonth, lastVisit, assignment, openRequest, unread] = await Promise.all([
    db.member.findUniqueOrThrow({
      where: { id: pc.memberId },
      select: {
        id: true,
        fullName: true,
        memberCode: true,
        joinedOn: true,
        suspendedAt: true,
        homeBranchId: true,
        homeBranch: { select: { name: true } },
      },
    }),
    db.subscription.findMany({
      where: { memberId: pc.memberId },
      include: portalSubscriptionInclude,
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
      take: 24,
    }),
    db.checkIn.findFirst({
      where: { memberId: pc.memberId, checkOutAt: null, checkInAt: { gte: staleBefore } },
      select: { checkInAt: true, branch: { select: { name: true } } },
    }),
    db.checkIn.count({ where: { memberId: pc.memberId, localDate: { gte: toDbDate(startOfMonth(pc.today)) } } }),
    db.checkIn.findFirst({ where: { memberId: pc.memberId }, orderBy: { checkInAt: 'desc' }, select: { checkInAt: true } }),
    currentAssignment(db, pc),
    db.renewalRequest.findFirst({ where: { memberId: pc.memberId, status: 'OPEN' }, include: renewalInclude }),
    db.notification.count({ where: { ...inboxWhere(pc), readAt: null } }),
  ]);

  const live = subs.filter((s) => s.state !== 'CANCELLED');
  const covers = (s: PortalSubscription) =>
    fromDbDate(s.startDate) <= pc.today && fromDbDate(s.effectiveEndDate) >= pc.today;
  const current = live.find(covers) ?? null;
  const upcoming = live.filter((s) => fromDbDate(s.startDate) > pc.today).reverse();
  const lastEnded = current ? null : (live.find((s) => fromDbDate(s.effectiveEndDate) < pc.today) ?? null);

  const eligibility = checkEligibility({
    archived: false,
    suspended: m.suspendedAt !== null,
    // The reason is a staff note: the member is told to speak to the desk instead.
    suspendedReason: null,
    branchId: m.homeBranchId,
    branchName: m.homeBranch.name,
    today: pc.today,
    subscriptions: subs.map((s) => ({
      id: s.id,
      planName: s.planName,
      state: s.state,
      startDate: fromDbDate(s.startDate),
      endDate: fromDbDate(s.effectiveEndDate),
      frozenFrom: fromDbDateOrNull(s.frozenFrom),
      frozenUntil: fromDbDateOrNull(s.frozenUntil),
      branchIds: s.plan.branches.map((b) => b.branchId),
      amountDue: moneyOut(s.amountDue),
    })),
  });

  const t = pc.auth.tenant;
  return {
    member: {
      id: m.id,
      fullName: m.fullName,
      firstName: m.fullName.trim().split(/\s+/)[0] ?? m.fullName,
      memberCode: m.memberCode,
      homeBranchName: m.homeBranch.name,
      joinedOn: fromDbDate(m.joinedOn),
      suspended: m.suspendedAt !== null,
    },
    gym: { name: t.name, phone: t.contactPhone, email: t.contactEmail, currency: t.currency, today: pc.today },
    current: current && toPortalMembership(current, pc),
    upcoming: upcoming.map((s) => toPortalMembership(s, pc)),
    lastEnded: lastEnded && toPortalMembership(lastEnded, pc),
    balanceDue: eligibility.balanceDue,
    canEnter: {
      eligible: eligibility.eligible,
      message: m.suspendedAt ? 'Your membership is on hold. Please speak to the front desk.' : eligibility.message,
    },
    openVisit: open && { branchName: open.branch.name, checkInAt: open.checkInAt.toISOString() },
    visitsThisMonth,
    lastVisitAt: lastVisit?.checkInAt.toISOString() ?? null,
    trainer: assignment && { fullName: assignment.trainer.fullName, specializations: assignment.trainer.specializations },
    openRenewalRequest: openRequest && toRenewalDto(openRequest, true),
    unreadNotifications: unread,
  };
}

// ------------------------------------------------------------------------------ check-in code

/** A rotating code for the desk scanner. Signed here; the app only shows it. */
export async function cardCode(db: Db, pc: PortalContext, now = new Date()): Promise<MemberCardCodeDto> {
  const m = await db.member.findUniqueOrThrow({
    where: { id: pc.memberId },
    select: { cardVersion: true, memberCode: true, fullName: true },
  });
  const window = appCodeWindow(now);
  const token = appCode(pc.tenantId, pc.memberId, m.cardVersion, window);
  return {
    token,
    qrSvg: await qrSvg(token),
    refreshAt: new Date((window + 1) * APP_CODE_WINDOW_SECONDS * 1000).toISOString(),
    memberCode: m.memberCode,
    fullName: m.fullName,
    gymName: pc.auth.tenant.name,
  };
}

// ------------------------------------------------------------------------------ history

export async function memberships(db: Db, pc: PortalContext): Promise<PortalMembershipDto[]> {
  const subs = await db.subscription.findMany({
    where: { memberId: pc.memberId },
    include: portalSubscriptionInclude,
    orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });
  return subs.map((s) => toPortalMembership(s, pc));
}

export async function payments(db: Db, pc: PortalContext): Promise<PortalPaymentDto[]> {
  const rows = await db.payment.findMany({
    where: { memberId: pc.memberId },
    include: { subscription: { select: { planName: true } } },
    orderBy: { paidAt: 'desc' },
    take: 100,
  });
  return rows.map((p) => ({
    id: p.id,
    receiptNo: p.receiptNo,
    planName: p.subscription.planName,
    amount: moneyOut(p.amount),
    refunded: moneyOut(p.refundedAmount),
    method: p.method,
    status: p.status,
    paidAt: p.paidAt.toISOString(),
  }));
}

export async function visits(db: Db, pc: PortalContext): Promise<MemberVisitsDto> {
  const [items, visitsThisMonth, visitsLast30Days] = await Promise.all([
    db.checkIn.findMany({
      where: { memberId: pc.memberId },
      orderBy: { checkInAt: 'desc' },
      take: 60,
      select: { id: true, checkInAt: true, checkOutAt: true, branch: { select: { name: true } } },
    }),
    db.checkIn.count({ where: { memberId: pc.memberId, localDate: { gte: toDbDate(startOfMonth(pc.today)) } } }),
    db.checkIn.count({ where: { memberId: pc.memberId, localDate: { gte: toDbDate(addDays(pc.today, -29)) } } }),
  ]);
  return {
    visitsThisMonth,
    visitsLast30Days,
    items: items.map((c) => ({
      id: c.id,
      branchName: c.branch.name,
      checkInAt: c.checkInAt.toISOString(),
      checkOutAt: c.checkOutAt?.toISOString() ?? null,
      durationMinutes: c.checkOutAt ? Math.round((c.checkOutAt.getTime() - c.checkInAt.getTime()) / 60_000) : null,
    })),
  };
}

// ------------------------------------------------------------------------------ training

function currentAssignment(db: Db, pc: PortalContext) {
  const today = toDbDate(pc.today);
  return db.trainerAssignment.findFirst({
    where: {
      memberId: pc.memberId,
      startDate: { lte: today },
      OR: [{ endDate: null }, { endDate: { gte: today } }],
      trainer: { isActive: true },
    },
    orderBy: { startDate: 'desc' },
    select: { trainer: { select: { id: true, fullName: true, specializations: true, bio: true } } },
  });
}

const sessionInclude = {
  branch: { select: { name: true } },
  trainer: { select: { fullName: true } },
} satisfies Prisma.TrainingSessionInclude;

function toPortalSession(s: Prisma.TrainingSessionGetPayload<{ include: typeof sessionInclude }>): PortalSessionDto {
  return {
    id: s.id,
    date: fromDbDate(s.date),
    startTime: s.startMinute === null ? null : minutesToTime(s.startMinute),
    durationMinutes: s.durationMinutes,
    status: s.status,
    branchName: s.branch.name,
    trainerName: s.trainer.fullName,
  };
}

export async function training(db: Db, pc: PortalContext): Promise<MemberTrainingDto> {
  const today = toDbDate(pc.today);
  const [assignment, upcoming, recent] = await Promise.all([
    currentAssignment(db, pc),
    db.trainingSession.findMany({
      where: { memberId: pc.memberId, status: 'SCHEDULED', date: { gte: today } },
      include: sessionInclude,
      orderBy: [{ date: 'asc' }, { startMinute: 'asc' }],
      take: 20,
    }),
    db.trainingSession.findMany({
      where: { memberId: pc.memberId, OR: [{ date: { lt: today } }, { status: { not: 'SCHEDULED' } }] },
      include: sessionInclude,
      orderBy: [{ date: 'desc' }, { startMinute: 'desc' }],
      take: 20,
    }),
  ]);
  let trainer: MemberTrainingDto['trainer'] = null;
  if (assignment) {
    const shifts = await db.trainerShift.findMany({
      where: { trainerId: assignment.trainer.id },
      include: { branch: { select: { name: true } } },
      orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
    });
    trainer = {
      fullName: assignment.trainer.fullName,
      specializations: assignment.trainer.specializations,
      bio: assignment.trainer.bio,
      shifts: shifts.map((s) => ({
        id: s.id,
        weekday: s.weekday,
        branchId: s.branchId,
        branchName: s.branch.name,
        start: minutesToTime(s.startMinute),
        end: minutesToTime(s.endMinute),
      })),
    };
  }
  return { trainer, upcoming: upcoming.map(toPortalSession), recent: recent.map(toPortalSession) };
}

// ------------------------------------------------------------------------------ plans and renewals

/** Active plans sold at the member's home branch, priced as the desk would charge them. */
export async function plans(db: Db, pc: PortalContext): Promise<PortalPlanDto[]> {
  const member = await db.member.findUniqueOrThrow({ where: { id: pc.memberId }, select: { homeBranchId: true } });
  const [rows, earlier] = await Promise.all([
    db.membershipPlan.findMany({
      where: {
        isActive: true,
        OR: [{ branches: { none: {} } }, { branches: { some: { branchId: member.homeBranchId } } }],
      },
      orderBy: [{ price: 'asc' }, { name: 'asc' }],
    }),
    // The same rule as a sale: the registration fee applies to a first membership only.
    db.subscription.count({ where: { memberId: pc.memberId, state: 'ACTIVE' } }),
  ]);
  return rows.map((p) => {
    const registrationFee = earlier === 0 ? moneyOut(p.registrationFee) : '0.00';
    const charge = computeCharge({
      price: moneyOut(p.price),
      registrationFee,
      taxRatePercent: p.taxRatePercent.toString(),
      taxInclusive: p.taxInclusive,
    });
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      durationValue: p.durationValue,
      durationUnit: p.durationUnit,
      price: moneyOut(p.price),
      total: charge.total,
      taxRatePercent: p.taxRatePercent.toString(),
      registrationFee,
    };
  });
}

export async function renewalRequests(db: Db, pc: PortalContext): Promise<RenewalRequestDto[]> {
  const rows = await db.renewalRequest.findMany({
    where: { memberId: pc.memberId },
    include: renewalInclude,
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map((r) => toRenewalDto(r, true));
}

/** Asks the desk to renew. No money moves here: staff sell the membership and take payment. */
export async function requestRenewal(
  tx: TenantTx,
  pc: PortalContext,
  input: Required<Pick<RenewalRequestCreateInput, 'planId'>> & { note: string },
): Promise<RenewalRequestDto> {
  const member = await tx.member.findUniqueOrThrow({ where: { id: pc.memberId }, select: { suspendedAt: true } });
  if (member.suspendedAt) throw badRequest('Your membership is on hold. Please speak to the front desk.');
  const available = await plans(tx, pc);
  if (!available.some((p) => p.id === input.planId)) {
    throw badRequest('This plan is not available', { planId: ['Choose one of the plans shown'] });
  }
  const open = await tx.renewalRequest.findFirst({ where: { memberId: pc.memberId, status: 'OPEN' }, select: { id: true } });
  if (open) throw conflict('You already have a renewal request waiting at the desk', 'RENEWAL_ALREADY_OPEN');
  let created: RenewalRow;
  try {
    created = await tx.renewalRequest.create({
      data: { tenantId: pc.tenantId, memberId: pc.memberId, planId: input.planId, note: input.note },
      include: renewalInclude,
    });
  } catch (err) {
    // Two taps at once: the partial unique index keeps one open request per member.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflict('You already have a renewal request waiting at the desk', 'RENEWAL_ALREADY_OPEN');
    }
    throw err;
  }
  await audit(
    pc.req,
    { action: 'renewal_request.created', entityType: 'RenewalRequest', entityId: created.id, metadata: { planId: input.planId } },
    tx,
  );
  return toRenewalDto(created, true);
}

export async function cancelRenewalRequest(tx: TenantTx, pc: PortalContext, id: string): Promise<RenewalRequestDto> {
  const { count } = await tx.renewalRequest.updateMany({
    where: { id, memberId: pc.memberId, status: 'OPEN' },
    data: { status: 'CANCELLED', handledAt: new Date() },
  });
  if (count === 0) {
    const exists = await tx.renewalRequest.findFirst({ where: { id, memberId: pc.memberId }, select: { id: true } });
    if (!exists) throw notFound('Request');
    throw conflict('This request was already handled', 'REQUEST_CLOSED');
  }
  await audit(pc.req, { action: 'renewal_request.cancelled', entityType: 'RenewalRequest', entityId: id }, tx);
  return toRenewalDto(await tx.renewalRequest.findUniqueOrThrow({ where: { id }, include: renewalInclude }), true);
}

// ------------------------------------------------------------------------------ support

export async function supportTickets(db: Db, pc: PortalContext): Promise<SupportTicketDto[]> {
  const rows = await db.supportTicket.findMany({
    where: { memberId: pc.memberId },
    include: ticketInclude,
    orderBy: { lastMessageAt: 'desc' },
    take: 100,
  });
  return rows.map(toTicketDto);
}

async function ownTicket(db: Db, pc: PortalContext, id: string) {
  const t = await db.supportTicket.findFirst({ where: { id, memberId: pc.memberId }, include: ticketInclude });
  if (!t) throw notFound('Request');
  return t;
}

export async function supportTicket(db: Db, pc: PortalContext, id: string) {
  return ticketDetail(db, pc, await ownTicket(db, pc, id), true);
}

const OPEN_TICKET_LIMIT = 10;

export async function createSupportTicket(
  tx: TenantTx,
  pc: PortalContext,
  input: Required<SupportTicketCreateInput>,
): Promise<SupportTicketDetailDto> {
  const open = await tx.supportTicket.count({ where: { memberId: pc.memberId, status: 'OPEN' } });
  if (open >= OPEN_TICKET_LIMIT) {
    throw new AppError(429, 'TOO_MANY_OPEN_REQUESTS', 'You have many open requests. Please wait for the gym to answer them.');
  }
  const ticket = await tx.supportTicket.create({
    data: { tenantId: pc.tenantId, memberId: pc.memberId, category: input.category, subject: input.subject },
  });
  await tx.supportMessage.create({
    data: { tenantId: pc.tenantId, ticketId: ticket.id, fromMember: true, authorUserId: pc.userId, body: input.message },
  });
  await audit(
    pc.req,
    { action: 'support.created', entityType: 'SupportTicket', entityId: ticket.id, metadata: { category: input.category } },
    tx,
  );
  return supportTicket(tx, pc, ticket.id);
}

/** A member's reply reopens a resolved request: it goes back to the staff queue. */
export async function memberSupportReply(tx: TenantTx, pc: PortalContext, id: string, message: string) {
  await ownTicket(tx, pc, id);
  const now = new Date();
  await tx.supportMessage.create({ data: { tenantId: pc.tenantId, ticketId: id, fromMember: true, authorUserId: pc.userId, body: message } });
  await tx.supportTicket.update({
    where: { id },
    data: { status: 'OPEN', resolvedAt: null, awaitingReply: true, lastMessageAt: now },
  });
  return supportTicket(tx, pc, id);
}

// ------------------------------------------------------------------------------ notifications

export async function notifications(db: Db, pc: PortalContext): Promise<AppNotificationListDto> {
  const where = inboxWhere(pc);
  const [rows, unread] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, subject: true, body: true, readAt: true, createdAt: true },
    }),
    db.notification.count({ where: { ...where, readAt: null } }),
  ]);
  return {
    items: rows.map(
      (n): AppNotificationDto => ({
        id: n.id,
        title: n.subject,
        body: n.body,
        read: n.readAt !== null,
        createdAt: n.createdAt.toISOString(),
      }),
    ),
    unread,
  };
}

/** Marks the given notifications read, or all of them. Only the member's own are touched. */
export async function markNotificationsRead(db: Db, pc: PortalContext, ids?: string[]): Promise<number> {
  const { count } = await db.notification.updateMany({
    where: { ...inboxWhere(pc), readAt: null, ...(ids && { id: { in: ids } }) },
    data: { readAt: new Date() },
  });
  return count;
}

// ------------------------------------------------------------------------------ profile and settings

export async function profile(db: Db, pc: PortalContext): Promise<MemberProfileDto> {
  const m = await db.member.findUniqueOrThrow({
    where: { id: pc.memberId },
    select: {
      fullName: true,
      memberCode: true,
      email: true,
      phone: true,
      emailOptOutAt: true,
      smsOptOutAt: true,
      whatsappOptOutAt: true,
      marketingOptIn: true,
      homeBranch: { select: { name: true } },
    },
  });
  return {
    fullName: m.fullName,
    memberCode: m.memberCode,
    email: m.email,
    phone: m.phone,
    homeBranchName: m.homeBranch.name,
    preferences: {
      email: m.emailOptOutAt === null,
      sms: m.smsOptOutAt === null,
      whatsapp: m.whatsappOptOutAt === null,
      marketing: m.marketingOptIn,
    },
    pushPublicKey: pushAvailable() ? (config.VAPID_PUBLIC_KEY ?? null) : null,
  };
}

/** The member's own message choices. The same rules as the desk: an opt-out keeps its first date. */
export async function updatePreferences(tx: TenantTx, pc: PortalContext, input: MemberPreferencesInput) {
  const before = await tx.member.findUniqueOrThrow({
    where: { id: pc.memberId },
    select: { emailOptOutAt: true, smsOptOutAt: true, whatsappOptOutAt: true },
  });
  const now = new Date();
  const optOut = (allowed: boolean, prior: Date | null) => (allowed ? null : (prior ?? now));
  await tx.member.update({
    where: { id: pc.memberId },
    data: {
      emailOptOutAt: optOut(input.email, before.emailOptOutAt),
      smsOptOutAt: optOut(input.sms, before.smsOptOutAt),
      whatsappOptOutAt: optOut(input.whatsapp, before.whatsappOptOutAt),
      marketingOptIn: input.marketing,
    },
  });
  await audit(
    pc.req,
    { action: 'member.preferences_updated', entityType: 'Member', entityId: pc.memberId, metadata: { ...input } },
    tx,
  );
  return profile(tx, pc);
}

// ------------------------------------------------------------------------------ web push

const MAX_DEVICES = 10;

/** Saves this browser's push subscription for the signed-in member. A device belongs to whoever signed in last. */
export async function addPushSubscription(db: TenantDb, pc: PortalContext, input: PushSubscriptionInput, userAgent: string) {
  if (!pushAvailable()) throw new AppError(503, 'PUSH_UNAVAILABLE', 'Notifications on this device are not set up for this gym yet');
  // The endpoint is unique across gyms, so a device that moves to another login is released first.
  await prisma.pushSubscription.deleteMany({
    where: { endpoint: input.endpoint, NOT: { userId: pc.userId, tenantId: pc.tenantId } },
  });
  await db.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: {
      tenantId: pc.tenantId,
      userId: pc.userId,
      endpoint: input.endpoint,
      p256dh: input.keys.p256dh,
      auth: input.keys.auth,
      userAgent: userAgent.slice(0, 300),
    },
    update: { p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: userAgent.slice(0, 300) },
  });
  // Keep the newest few devices.
  const extra = await db.pushSubscription.findMany({
    where: { userId: pc.userId },
    orderBy: { updatedAt: 'desc' },
    skip: MAX_DEVICES,
    select: { id: true },
  });
  if (extra.length) await db.pushSubscription.deleteMany({ where: { id: { in: extra.map((e) => e.id) } } });
}

export async function removePushSubscription(db: TenantDb, pc: PortalContext, endpoint: string) {
  await db.pushSubscription.deleteMany({ where: { endpoint, userId: pc.userId } });
}

