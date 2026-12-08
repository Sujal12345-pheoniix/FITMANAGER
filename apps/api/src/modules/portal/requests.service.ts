/**
 * The staff side of member requests (Phase 5): renewal requests and support conversations from
 * the member app. Staff see the requests of members at their branches. Every answer is also sent
 * to the member's app inbox.
 */
import {
  formatCalendarDate,
  type RenewalRequestDto,
  type RenewalRequestStatus,
  type RequestsSummaryDto,
  type SubscriptionDto,
  type SupportStatus,
  type SupportTicketDetailDto,
  type SupportTicketDto,
} from '@fitmanager/shared';
import type { Prisma } from '@prisma/client';
import { audit } from '../../core/audit';
import { conflict, notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import type { TenantDb } from '../../core/tenant-db';
import { assertMemberVisible, type OpContext, visibleBranchIds } from '../billing/billing.service';
import { emitAppMessage } from '../messaging/outbox';
import { renewalInclude, ticketDetail, ticketInclude, toRenewalDto, toTicketDto } from './portal.service';

type Db = TenantDb | TenantTx;

function memberScope(ctx: OpContext): { member?: Prisma.MemberWhereInput } {
  const ids = visibleBranchIds(ctx);
  return ids ? { member: { homeBranchId: { in: ids } } } : {};
}

const msgCtx = (ctx: OpContext) => ({ tenantId: ctx.tenantId, today: ctx.today, req: ctx.req });

export async function requestsSummary(db: Db, ctx: OpContext): Promise<RequestsSummaryDto> {
  const canRenew = ctx.auth.permissions.has('subscriptions.read');
  const canSupport = ctx.auth.permissions.has('support.manage');
  const [openRenewals, awaitingSupport] = await Promise.all([
    canRenew ? db.renewalRequest.count({ where: { status: 'OPEN', ...memberScope(ctx) } }) : 0,
    canSupport ? db.supportTicket.count({ where: { status: 'OPEN', awaitingReply: true, ...memberScope(ctx) } }) : 0,
  ]);
  return { openRenewals, awaitingSupport };
}

// ------------------------------------------------------------------------------ renewals

export async function listRenewalRequests(db: Db, ctx: OpContext, status: RenewalRequestStatus = 'OPEN'): Promise<RenewalRequestDto[]> {
  const rows = await db.renewalRequest.findMany({
    where: { status, ...memberScope(ctx) },
    include: renewalInclude,
    // Oldest first while waiting; newest first once handled.
    orderBy: { createdAt: status === 'OPEN' ? 'asc' : 'desc' },
    take: 200,
  });
  return rows.map((r) => toRenewalDto(r));
}

async function openRequest(tx: TenantTx, ctx: OpContext, id: string) {
  const r = await tx.renewalRequest.findUnique({ where: { id }, include: renewalInclude });
  if (!r) throw notFound('Request');
  assertMemberVisible(ctx, r.member);
  if (r.status !== 'OPEN') throw conflict('This request was already handled', 'REQUEST_CLOSED');
  return r;
}

/** Closes the request in the same transaction as the sale that fulfils it. */
export async function completeRenewalRequest(
  tx: TenantTx,
  ctx: OpContext,
  id: string,
  memberId: string,
  sub: SubscriptionDto,
) {
  const r = await openRequest(tx, ctx, id);
  if (r.member.id !== memberId) throw conflict('This request is from another member', 'REQUEST_MEMBER_MISMATCH');
  // The status guard settles a race with the member cancelling it.
  const { count } = await tx.renewalRequest.updateMany({
    where: { id, status: 'OPEN' },
    data: { status: 'COMPLETED', subscriptionId: sub.id, handledById: ctx.userId, handledAt: new Date() },
  });
  if (count === 0) throw conflict('This request was already handled', 'REQUEST_CLOSED');
  await audit(
    ctx.req,
    { action: 'renewal_request.completed', entityType: 'RenewalRequest', entityId: id, metadata: { subscriptionId: sub.id } },
    tx,
  );
  await emitAppMessage(tx, msgCtx(ctx), memberId, {
    title: 'Membership renewed',
    body: `${sub.planName} runs from ${formatCalendarDate(sub.startDate)} to ${formatCalendarDate(sub.effectiveEndDate)}.`,
    dedupeKey: `renewal:${id}:completed`,
    triggeredById: ctx.userId,
  });
}

export async function declineRenewalRequest(tx: TenantTx, ctx: OpContext, id: string, reason: string): Promise<RenewalRequestDto> {
  const r = await openRequest(tx, ctx, id);
  const { count } = await tx.renewalRequest.updateMany({
    where: { id, status: 'OPEN' },
    data: { status: 'DECLINED', responseNote: reason, handledById: ctx.userId, handledAt: new Date() },
  });
  if (count === 0) throw conflict('This request was already handled', 'REQUEST_CLOSED');
  await audit(ctx.req, { action: 'renewal_request.declined', entityType: 'RenewalRequest', entityId: id, metadata: { reason } }, tx);
  await emitAppMessage(tx, msgCtx(ctx), r.member.id, {
    title: 'Renewal request declined',
    body: `Your request for ${r.plan.name} was declined: ${reason}`,
    dedupeKey: `renewal:${id}:declined`,
    triggeredById: ctx.userId,
  });
  return toRenewalDto(await tx.renewalRequest.findUniqueOrThrow({ where: { id }, include: renewalInclude }));
}

// ------------------------------------------------------------------------------ support

export async function listSupportTickets(db: Db, ctx: OpContext, status?: SupportStatus): Promise<SupportTicketDto[]> {
  const rows = await db.supportTicket.findMany({
    where: { ...(status && { status }), ...memberScope(ctx) },
    include: ticketInclude,
    // Waiting for an answer first, then the most recent.
    orderBy: [{ awaitingReply: 'desc' }, { lastMessageAt: 'desc' }],
    take: 200,
  });
  return rows.map(toTicketDto);
}

async function visibleTicket(db: Db, ctx: OpContext, id: string) {
  const t = await db.supportTicket.findUnique({ where: { id }, include: ticketInclude });
  if (!t) throw notFound('Request');
  assertMemberVisible(ctx, t.member);
  return t;
}

export async function supportTicketForStaff(db: Db, ctx: OpContext, id: string): Promise<SupportTicketDetailDto> {
  return ticketDetail(db, ctx, await visibleTicket(db, ctx, id), false);
}

export async function staffSupportReply(
  tx: TenantTx,
  ctx: OpContext,
  id: string,
  input: { message: string; resolve: boolean },
): Promise<SupportTicketDetailDto> {
  const t = await visibleTicket(tx, ctx, id);
  const now = new Date();
  const msg = await tx.supportMessage.create({
    data: { tenantId: ctx.tenantId, ticketId: id, fromMember: false, authorUserId: ctx.userId, body: input.message },
  });
  await tx.supportTicket.update({
    where: { id },
    data: {
      awaitingReply: false,
      lastMessageAt: now,
      ...(input.resolve && { status: 'RESOLVED', resolvedAt: now }),
    },
  });
  await audit(
    ctx.req,
    { action: 'support.replied', entityType: 'SupportTicket', entityId: id, metadata: { resolved: input.resolve } },
    tx,
  );
  const preview = input.message.length > 300 ? `${input.message.slice(0, 299)}…` : input.message;
  await emitAppMessage(tx, msgCtx(ctx), t.member.id, {
    title: `Reply: ${t.subject}`,
    body: preview,
    dedupeKey: `support:${msg.id}`,
    triggeredById: ctx.userId,
  });
  return supportTicketForStaff(tx, ctx, id);
}

export async function setSupportStatus(tx: TenantTx, ctx: OpContext, id: string, status: SupportStatus) {
  const t = await visibleTicket(tx, ctx, id);
  if (t.status !== status) {
    await tx.supportTicket.update({
      where: { id },
      data:
        status === 'RESOLVED'
          ? { status, resolvedAt: new Date(), awaitingReply: false }
          : { status, resolvedAt: null },
    });
    await audit(ctx.req, { action: `support.${status === 'RESOLVED' ? 'resolved' : 'reopened'}`, entityType: 'SupportTicket', entityId: id }, tx);
  }
  return supportTicketForStaff(tx, ctx, id);
}
