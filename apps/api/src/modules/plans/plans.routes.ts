import { planSchema, todayIn, uuidSchema, type PlanDto, type PlanValues } from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../core/audit';
import { requirePermission, tenantContext } from '../../core/auth';
import { badRequest, conflict, notFound } from '../../core/errors';
import { inTransaction, type TenantTx } from '../../core/idempotency';
import type { TenantDb } from '../../core/tenant-db';
import { moneyOut, toDbDate } from '../../lib/db-values';

export const plansRouter = Router();

const planInclude = { branches: { select: { branchId: true } } } satisfies Prisma.MembershipPlanInclude;
type PlanRow = Prisma.MembershipPlanGetPayload<{ include: typeof planInclude }>;

function toPlanDto(p: PlanRow, activeSubscriptions: number): PlanDto {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    durationValue: p.durationValue,
    durationUnit: p.durationUnit,
    price: moneyOut(p.price),
    registrationFee: moneyOut(p.registrationFee),
    taxRatePercent: p.taxRatePercent.toString(),
    taxInclusive: p.taxInclusive,
    allowDiscount: p.allowDiscount,
    maxFreezeDays: p.maxFreezeDays,
    maxFreezeCount: p.maxFreezeCount,
    branchIds: p.branches.map((b) => b.branchId),
    isActive: p.isActive,
    activeSubscriptions,
    createdAt: p.createdAt.toISOString(),
  };
}

/** Live subscriptions per plan: not cancelled and not yet ended. */
async function activeCounts(db: TenantDb, tz: string, planIds: string[]) {
  if (planIds.length === 0) return new Map<string, number>();
  const rows = await db.subscription.groupBy({
    by: ['planId'],
    where: {
      planId: { in: planIds },
      state: 'ACTIVE',
      effectiveEndDate: { gte: toDbDate(todayIn(tz)) },
    },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.planId, r._count._all]));
}

function nameTaken(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw conflict('Another plan already has this name', 'PLAN_NAME_TAKEN', { name: ['Already in use'] });
  }
  throw err;
}

async function checkBranches(tx: TenantTx, branchIds: string[]) {
  const unique = [...new Set(branchIds)];
  if (unique.length === 0) return unique;
  const found = await tx.branch.count({ where: { id: { in: unique } } });
  if (found !== unique.length) throw badRequest('Choose valid branches', { branchIds: ['Unknown branch'] });
  return unique;
}

function planData(input: PlanValues) {
  return {
    name: input.name,
    description: input.description,
    durationValue: input.durationValue,
    durationUnit: input.durationUnit,
    price: input.price,
    registrationFee: input.registrationFee,
    taxRatePercent: input.taxRatePercent,
    taxInclusive: input.taxInclusive,
    allowDiscount: input.allowDiscount,
    maxFreezeDays: input.maxFreezeDays,
    maxFreezeCount: input.maxFreezeCount,
    isActive: input.isActive,
  };
}

plansRouter.get('/', requirePermission('plans.read'), async (req, res) => {
  const { db, auth } = tenantContext(req);
  const { includeInactive } = z.object({ includeInactive: z.enum(['true', 'false']).optional() }).parse(req.query);
  const plans = await db.membershipPlan.findMany({
    where: includeInactive === 'true' ? {} : { isActive: true },
    include: planInclude,
    orderBy: [{ isActive: 'desc' }, { price: 'asc' }, { name: 'asc' }],
  });
  const counts = await activeCounts(db, auth.tenant.timezone, plans.map((p) => p.id));
  res.json({ items: plans.map((p) => toPlanDto(p, counts.get(p.id) ?? 0)) });
});

plansRouter.get('/:id', requirePermission('plans.read'), async (req, res) => {
  const { db, auth } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const plan = await db.membershipPlan.findUnique({ where: { id }, include: planInclude });
  if (!plan) throw notFound('Plan');
  const counts = await activeCounts(db, auth.tenant.timezone, [id]);
  res.json(toPlanDto(plan, counts.get(id) ?? 0));
});

plansRouter.post('/', requirePermission('plans.manage'), async (req, res) => {
  const { db, tenantId } = tenantContext(req);
  const input = planSchema.parse(req.body);
  const plan = await inTransaction(db, async (tx) => {
    const branchIds = await checkBranches(tx, input.branchIds);
    const created = await tx.membershipPlan.create({ data: { tenantId, ...planData(input) } }).catch(nameTaken);
    if (branchIds.length) {
      await tx.planBranch.createMany({ data: branchIds.map((branchId) => ({ tenantId, planId: created.id, branchId })) });
    }
    await audit(req, { action: 'plan.created', entityType: 'MembershipPlan', entityId: created.id, metadata: input }, tx);
    return tx.membershipPlan.findUniqueOrThrow({ where: { id: created.id }, include: planInclude });
  });
  res.status(201).json(toPlanDto(plan, 0));
});

/** Full replacement of a plan's settings. Existing subscriptions keep their snapshot prices. */
plansRouter.put('/:id', requirePermission('plans.manage'), async (req, res) => {
  const { db, tenantId, auth } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = planSchema.parse(req.body);
  const plan = await inTransaction(db, async (tx) => {
    const before = await tx.membershipPlan.findUnique({ where: { id }, include: planInclude });
    if (!before) throw notFound('Plan');
    const branchIds = await checkBranches(tx, input.branchIds);
    await tx.membershipPlan.update({ where: { id }, data: planData(input) }).catch(nameTaken);
    await tx.planBranch.deleteMany({ where: { planId: id } });
    if (branchIds.length) {
      await tx.planBranch.createMany({ data: branchIds.map((branchId) => ({ tenantId, planId: id, branchId })) });
    }
    await audit(
      req,
      {
        action: before.isActive && !input.isActive ? 'plan.deactivated' : 'plan.updated',
        entityType: 'MembershipPlan',
        entityId: id,
        metadata: { before: toPlanDto(before, 0), after: input } as unknown as Prisma.InputJsonValue,
      },
      tx,
    );
    return tx.membershipPlan.findUniqueOrThrow({ where: { id }, include: planInclude });
  });
  const counts = await activeCounts(db, auth.tenant.timezone, [id]);
  res.json(toPlanDto(plan, counts.get(id) ?? 0));
});

/** Copies a plan as an inactive draft named "<name> (copy)", "<name> (copy 2)", … */
plansRouter.post('/:id/duplicate', requirePermission('plans.manage'), async (req, res) => {
  const { db, tenantId } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const plan = await inTransaction(db, async (tx) => {
    const src = await tx.membershipPlan.findUnique({ where: { id }, include: planInclude });
    if (!src) throw notFound('Plan');
    const base = `${src.name} (copy`;
    const taken = new Set(
      (await tx.membershipPlan.findMany({ where: { name: { startsWith: base } }, select: { name: true } })).map(
        (p) => p.name,
      ),
    );
    let name = `${base})`;
    for (let n = 2; taken.has(name); n++) name = `${base} ${n})`;
    if (name.length > 120) throw badRequest('Plan name is too long to copy');

    const { id: _id, tenantId: _t, createdAt: _c, updatedAt: _u, branches, ...fields } = src;
    const copy = await tx.membershipPlan.create({ data: { ...fields, tenantId, name, isActive: false } });
    if (branches.length) {
      await tx.planBranch.createMany({
        data: branches.map((b) => ({ tenantId, planId: copy.id, branchId: b.branchId })),
      });
    }
    await audit(
      req,
      { action: 'plan.duplicated', entityType: 'MembershipPlan', entityId: copy.id, metadata: { sourcePlanId: id, name } },
      tx,
    );
    return tx.membershipPlan.findUniqueOrThrow({ where: { id: copy.id }, include: planInclude });
  });
  res.status(201).json(toPlanDto(plan, 0));
});
