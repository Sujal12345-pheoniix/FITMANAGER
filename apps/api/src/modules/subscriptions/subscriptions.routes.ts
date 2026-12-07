import {
  addDays,
  cancelSchema,
  extendSchema,
  freezeSchema,
  subscriptionListQuerySchema,
  uuidSchema,
  type SubscriptionDetailDto,
  type SubscriptionDto,
  type SubscriptionFilter,
} from '@fitmanager/shared';
import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, tenantContext } from '../../core/auth';
import { idempotentWrite, type TenantTx } from '../../core/idempotency';
import { toDbDate } from '../../lib/db-values';
import {
  adjustmentInclude,
  paymentInclude,
  subscriptionInclude,
  toAdjustmentDto,
  toPaymentDto,
  toSubscriptionDto,
} from '../billing/billing.dto';
import {
  cancelSubscription,
  extendSubscription,
  freezeSubscription,
  loadSubscription,
  opContext,
  type OpContext,
  unfreezeSubscription,
  visibleBranchIds,
} from '../billing/billing.service';

export const subscriptionsRouter = Router();

/**
 * Where-clause for the subscription filters. "Expiring" and "expired" leave out members who
 * have already renewed (they hold a live subscription starting after today, or still running).
 */
export function subscriptionFilterWhere(
  ctx: OpContext,
  filter: SubscriptionFilter,
  extra: { branchId?: string; planId?: string; q?: string } = {},
): Prisma.SubscriptionWhereInput {
  const today = toDbDate(ctx.today);
  const visible = visibleBranchIds(ctx);
  const member: Prisma.MemberWhereInput = { archivedAt: null };
  if (visible) member.homeBranchId = { in: visible };
  if (extra.branchId) member.AND = [{ homeBranchId: extra.branchId }];
  if (extra.q) {
    const digits = extra.q.replace(/\D/g, '');
    member.OR = [
      { fullName: { contains: extra.q, mode: 'insensitive' } },
      { memberCode: { startsWith: extra.q, mode: 'insensitive' } },
      ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : []),
    ];
  }

  const where: Prisma.SubscriptionWhereInput = { ...(extra.planId && { planId: extra.planId }) };
  const running = { state: 'ACTIVE' as const, startDate: { lte: today } };
  const notRenewed: Prisma.MemberWhereInput = {
    subscriptions: { none: { state: 'ACTIVE', startDate: { gt: today } } },
  };

  const expiringWithin = (days: number): Prisma.SubscriptionWhereInput => ({
    ...running,
    effectiveEndDate: { gte: today, lte: toDbDate(addDays(ctx.today, days)) },
  });

  switch (filter) {
    case 'all':
      break;
    case 'active':
      Object.assign(where, running, { effectiveEndDate: { gte: today } });
      break;
    case 'expiring_today':
      Object.assign(where, running, { effectiveEndDate: today });
      member.subscriptions = notRenewed.subscriptions;
      break;
    case 'expiring_3':
    case 'expiring_7':
    case 'expiring_15':
    case 'expiring_30':
      Object.assign(where, expiringWithin(Number(filter.split('_')[1])));
      member.subscriptions = notRenewed.subscriptions;
      break;
    case 'expired':
      Object.assign(where, { state: 'ACTIVE', effectiveEndDate: { lt: today } });
      // Only the member's latest period, and only if nothing live follows it.
      member.subscriptions = { none: { state: 'ACTIVE', effectiveEndDate: { gte: today } } };
      break;
    case 'pending_payment':
      where.amountDue = { gt: 0 };
      break;
  }
  where.member = member;
  return where;
}

const SORT: Record<z.infer<typeof subscriptionListQuerySchema>['sort'], Prisma.SubscriptionOrderByWithRelationInput[]> = {
  expiry_asc: [{ effectiveEndDate: 'asc' }, { createdAt: 'asc' }],
  expiry_desc: [{ effectiveEndDate: 'desc' }, { createdAt: 'desc' }],
  start_desc: [{ startDate: 'desc' }, { createdAt: 'desc' }],
  due_desc: [{ amountDue: 'desc' }, { effectiveEndDate: 'asc' }],
};

subscriptionsRouter.get('/', requirePermission('subscriptions.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const q = subscriptionListQuerySchema.parse(req.query);
  let where = subscriptionFilterWhere(ctx, q.filter, q);

  if (q.filter === 'expired') {
    // Show each lapsed member once, with their most recent period. DISTINCT ON needs memberId
    // first in ORDER BY, so pick those ids first, then sort and page them normally.
    const latest = await db.subscription.findMany({
      where,
      distinct: ['memberId'],
      orderBy: [{ memberId: 'asc' }, { effectiveEndDate: 'desc' }],
      select: { id: true },
    });
    where = { id: { in: latest.map((s) => s.id) } };
  }

  const [items, total] = await Promise.all([
    db.subscription.findMany({
      where,
      include: subscriptionInclude,
      orderBy: SORT[q.sort],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    db.subscription.count({ where }),
  ]);
  res.json({
    items: items.map((s): SubscriptionDto => toSubscriptionDto(s, ctx.today, ctx.expiringSoonDays)),
    page: q.page,
    pageSize: q.pageSize,
    total,
  });
});

async function detail(tx: TenantTx, ctx: OpContext, id: string): Promise<SubscriptionDetailDto> {
  const sub = await loadSubscription(tx, ctx, id);
  const [adjustments, payments] = await Promise.all([
    tx.subscriptionAdjustment.findMany({
      where: { subscriptionId: id },
      include: adjustmentInclude,
      orderBy: { createdAt: 'desc' },
    }),
    ctx.auth.permissions.has('payments.read')
      ? tx.payment.findMany({ where: { subscriptionId: id }, include: paymentInclude, orderBy: { paidAt: 'desc' } })
      : Promise.resolve([]),
  ]);
  return {
    subscription: toSubscriptionDto(sub, ctx.today, ctx.expiringSoonDays),
    adjustments: adjustments.map(toAdjustmentDto),
    payments: payments.map(toPaymentDto),
  };
}

subscriptionsRouter.get('/:id', requirePermission('subscriptions.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  res.json(await detail(db, ctx, uuidSchema.parse(req.params.id)));
});

const reasonSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) });

subscriptionsRouter.post('/:id/freeze', requirePermission('subscriptions.adjust'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = freezeSchema.parse(req.body);
  await idempotentWrite<SubscriptionDetailDto>(req, res, `POST /subscriptions/${id}/freeze`, async (tx) => {
    await freezeSubscription(tx, ctx, id, input);
    return { status: 200, body: await detail(tx, ctx, id) };
  });
});

subscriptionsRouter.post('/:id/unfreeze', requirePermission('subscriptions.adjust'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { reason } = reasonSchema.parse(req.body);
  await idempotentWrite<SubscriptionDetailDto>(req, res, `POST /subscriptions/${id}/unfreeze`, async (tx) => {
    await unfreezeSubscription(tx, ctx, id, reason);
    return { status: 200, body: await detail(tx, ctx, id) };
  });
});

subscriptionsRouter.post('/:id/extend', requirePermission('subscriptions.adjust'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = extendSchema.parse(req.body);
  await idempotentWrite<SubscriptionDetailDto>(req, res, `POST /subscriptions/${id}/extend`, async (tx) => {
    await extendSubscription(tx, ctx, id, input);
    return { status: 200, body: await detail(tx, ctx, id) };
  });
});

subscriptionsRouter.post('/:id/cancel', requirePermission('subscriptions.cancel'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = cancelSchema.parse(req.body);
  await idempotentWrite<SubscriptionDetailDto>(req, res, `POST /subscriptions/${id}/cancel`, async (tx) => {
    await cancelSubscription(tx, ctx, id, input);
    return { status: 200, body: await detail(tx, ctx, id) };
  });
});
