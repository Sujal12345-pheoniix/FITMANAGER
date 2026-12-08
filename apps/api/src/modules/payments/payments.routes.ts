import {
  addDays,
  type CalendarDate,
  paymentCreateSchema,
  paymentListQuerySchema,
  refundCreateSchema,
  startOfDayIn,
  subtractMoney,
  uuidSchema,
  type PaymentDto,
  type ReceiptDto,
} from '@fitmanager/shared';
import type { PaymentMethod, Prisma } from '@prisma/client';
import { Router } from 'express';
import { requirePermission, tenantContext } from '../../core/auth';
import { badRequest, notFound } from '../../core/errors';
import { idempotentWrite } from '../../core/idempotency';
import type { TenantDb } from '../../core/tenant-db';
import { fromDbDate, moneyOut } from '../../lib/db-values';
import { paymentInclude, toPaymentDto } from '../billing/billing.dto';
import {
  assertMemberVisible,
  opContext,
  type OpContext,
  recordPayment,
  refundPayment,
  visibleBranchIds,
} from '../billing/billing.service';

export const paymentsRouter = Router();

/** Calendar-day range in the gym's timezone → [start, end) instants. */
export function instantRange(tz: string, from?: CalendarDate, to?: CalendarDate) {
  return {
    ...(from && { gte: startOfDayIn(from, tz) }),
    ...(to && { lt: startOfDayIn(addDays(to, 1), tz) }),
  };
}

export function paymentWhere(
  ctx: OpContext,
  q: { from?: CalendarDate; to?: CalendarDate; method?: PaymentMethod; branchId?: string; memberId?: string; q?: string },
): Prisma.PaymentWhereInput {
  const and: Prisma.PaymentWhereInput[] = [];
  const visible = visibleBranchIds(ctx);
  if (visible) and.push({ member: { homeBranchId: { in: visible } } });
  if (q.q) {
    const digits = q.q.replace(/\D/g, '');
    and.push({
      OR: [
        { receiptNo: { contains: q.q, mode: 'insensitive' } },
        { member: { fullName: { contains: q.q, mode: 'insensitive' } } },
        { member: { memberCode: { startsWith: q.q, mode: 'insensitive' } } },
        ...(digits.length >= 3 ? [{ member: { phone: { contains: digits } } }] : []),
      ],
    });
  }
  if (q.from || q.to) and.push({ paidAt: instantRange(ctx.auth.tenant.timezone, q.from, q.to) });
  if (q.method) and.push({ method: q.method });
  if (q.branchId) and.push({ branchId: q.branchId });
  if (q.memberId) and.push({ memberId: q.memberId });
  return { AND: and };
}

paymentsRouter.get('/', requirePermission('payments.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const q = paymentListQuerySchema.parse(req.query);
  if (q.from && q.to && q.from > q.to) throw badRequest('The start date is after the end date');
  const where = paymentWhere(ctx, q);
  const [items, total, sums] = await Promise.all([
    db.payment.findMany({
      where,
      include: paymentInclude,
      orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    db.payment.count({ where }),
    db.payment.aggregate({ where, _sum: { amount: true, refundedAmount: true } }),
  ]);
  const gross = moneyOut(sums._sum.amount);
  const refunded = moneyOut(sums._sum.refundedAmount);
  res.json({
    items: items.map(toPaymentDto),
    page: q.page,
    pageSize: q.pageSize,
    total,
    summary: { count: total, gross, refunded, net: subtractMoney(gross, refunded) },
  });
});

paymentsRouter.get('/:id', requirePermission('payments.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const p = await db.payment.findUnique({
    where: { id: uuidSchema.parse(req.params.id) },
    include: { ...paymentInclude, member: { select: { fullName: true, memberCode: true, phone: true, homeBranchId: true } } },
  });
  if (!p) throw notFound('Payment');
  assertMemberVisible(ctx, p.member);
  res.json(toPaymentDto(p));
});

/**
 * A printable receipt. With `forMemberId` (the member app) the payment must be that member's, and
 * staff-only details are left out: internal notes and who recorded it.
 */
export async function loadReceipt(db: TenantDb, ctx: OpContext, id: string, forMemberId?: string): Promise<ReceiptDto> {
  const p = await db.payment.findUnique({
    where: { id },
    include: {
      ...paymentInclude,
      member: { select: { fullName: true, memberCode: true, phone: true, homeBranchId: true } },
      branch: { select: { name: true, address: true, phone: true } },
      subscription: {
        select: { planName: true, startDate: true, effectiveEndDate: true, finalAmount: true, amountPaid: true, amountDue: true },
      },
    },
  });
  if (!p) throw notFound('Payment');
  if (forMemberId) {
    if (p.memberId !== forMemberId) throw notFound('Payment');
  } else {
    assertMemberVisible(ctx, p.member);
  }
  const t = ctx.auth.tenant;
  const payment = toPaymentDto(p);
  return {
    payment: forMemberId
      ? { ...payment, notes: '', recordedByName: null, refunds: payment.refunds.map((r) => ({ ...r, recordedByName: null })) }
      : payment,
    gym: { name: t.name, phone: t.contactPhone, email: t.contactEmail, currency: t.currency, timezone: t.timezone },
    branch: p.branch,
    member: { fullName: p.member.fullName, memberCode: p.member.memberCode, phone: p.member.phone },
    subscription: {
      planName: p.subscription.planName,
      startDate: fromDbDate(p.subscription.startDate),
      effectiveEndDate: fromDbDate(p.subscription.effectiveEndDate),
      finalAmount: moneyOut(p.subscription.finalAmount),
      amountPaid: moneyOut(p.subscription.amountPaid),
      amountDue: moneyOut(p.subscription.amountDue),
    },
  };
}

paymentsRouter.get('/:id/receipt', requirePermission('payments.read'), async (req, res) => {
  const { db } = tenantContext(req);
  res.json(await loadReceipt(db, opContext(req), uuidSchema.parse(req.params.id)));
});

/** Records a manual payment (cash, UPI, …) against a membership. */
paymentsRouter.post('/', requirePermission('payments.record'), async (req, res) => {
  const ctx = opContext(req);
  const input = paymentCreateSchema.parse(req.body);
  await idempotentWrite<PaymentDto>(req, res, 'POST /payments', async (tx) => {
    const payment = await recordPayment(tx, ctx, input.subscriptionId, input);
    return { status: 201, body: toPaymentDto(payment) };
  });
});

paymentsRouter.post('/:id/refunds', requirePermission('payments.refund'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = refundCreateSchema.parse(req.body);
  await idempotentWrite<PaymentDto>(req, res, `POST /payments/${id}/refunds`, async (tx) => {
    const payment = await refundPayment(tx, ctx, id, input);
    return { status: 201, body: toPaymentDto(payment) };
  });
});
