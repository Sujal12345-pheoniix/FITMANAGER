/**
 * Expenses: money the gym pays out, by branch and category, with bill attachments. An expense is
 * never deleted; a mistake is voided with a reason, and every change is audited.
 */
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  type ExpenseCategoryDto,
  type ExpenseDto,
  type ExpenseListDto,
  type ExpenseListQuery,
  type expenseSchema,
  MAX_ATTACHMENTS_PER_EXPENSE,
  sumMoney,
  TRAINER_PAY_CATEGORY,
} from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import type { z } from 'zod';
import { audit } from '../../core/audit';
import { canAccessBranch } from '../../core/auth';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import type { TenantTx } from '../../core/idempotency';
import { storage } from '../../core/storage';
import type { TenantDb } from '../../core/tenant-db';
import { fromDbDate, moneyOut, toDbDate } from '../../lib/db-values';
import { cleanFileName, EXTENSION, prepareUpload } from '../../lib/files';
import { type OpContext, visibleBranchIds } from '../billing/billing.service';

type Db = TenantDb | TenantTx;
type ExpenseValues = z.output<typeof expenseSchema>;

// ------------------------------------------------------------------------------ categories

/**
 * Creates the starter categories and the built-in "Trainer pay" one, once per gym. Only the gym's
 * own categories are counted: a payout can create "Trainer pay" before anyone opens Expenses, and
 * that must not stop the starters being added. Categories are hidden, never deleted, so a gym that
 * has none of its own was never seeded.
 */
export async function ensureCategories(db: Db, tenantId: string) {
  const count = await db.expenseCategory.count({ where: { systemKey: null } });
  if (count === 0) {
    await db.expenseCategory.createMany({
      data: DEFAULT_EXPENSE_CATEGORIES.map((name) => ({ tenantId, name })),
      skipDuplicates: true,
    });
  }
  await trainerPayCategory(db, tenantId);
}

export async function trainerPayCategory(db: Db, tenantId: string) {
  const { systemKey, name } = TRAINER_PAY_CATEGORY;
  const found = await db.expenseCategory.findUnique({ where: { tenantId_systemKey: { tenantId, systemKey } } });
  if (found) return found;
  await db.expenseCategory.createMany({ data: [{ tenantId, name, systemKey }], skipDuplicates: true });
  const created = await db.expenseCategory.findUnique({ where: { tenantId_systemKey: { tenantId, systemKey } } });
  if (created) return created;
  // A gym category already uses the name: it becomes the built-in one.
  return db.expenseCategory.update({ where: { tenantId_name: { tenantId, name } }, data: { systemKey, isActive: true } });
}

export async function listCategories(db: Db, tenantId: string): Promise<ExpenseCategoryDto[]> {
  await ensureCategories(db, tenantId);
  const [rows, used] = await Promise.all([
    db.expenseCategory.findMany({ orderBy: [{ isActive: 'desc' }, { name: 'asc' }] }),
    db.expense.groupBy({ by: ['categoryId'], where: { voidedAt: null }, _count: { _all: true } }),
  ]);
  const n = new Map(used.map((u) => [u.categoryId, u._count._all]));
  return rows.map((c) => ({ id: c.id, name: c.name, systemKey: c.systemKey, isActive: c.isActive, expenseCount: n.get(c.id) ?? 0 }));
}

function categoryNameTaken(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw conflict('Another category already has this name', 'CATEGORY_NAME_TAKEN', { name: ['Already in use'] });
  }
  throw err;
}

export async function createCategory(tx: TenantTx, ctx: OpContext, name: string) {
  const c = await tx.expenseCategory.create({ data: { tenantId: ctx.tenantId, name } }).catch(categoryNameTaken);
  await audit(ctx.req, { action: 'expense_category.created', entityType: 'ExpenseCategory', entityId: c.id, metadata: { name } }, tx);
}

export async function updateCategory(tx: TenantTx, ctx: OpContext, id: string, input: { name?: string; isActive?: boolean }) {
  const c = await tx.expenseCategory.findUnique({ where: { id } });
  if (!c) throw notFound('Category');
  if (c.systemKey) throw badRequest('This category is built in and cannot be changed');
  await tx.expenseCategory.update({ where: { id }, data: input }).catch(categoryNameTaken);
  await audit(ctx.req, { action: 'expense_category.updated', entityType: 'ExpenseCategory', entityId: id, metadata: { before: { name: c.name, isActive: c.isActive }, after: input } }, tx);
}

// ------------------------------------------------------------------------------ expenses

const expenseInclude = {
  branch: { select: { id: true, name: true } },
  category: { select: { id: true, name: true } },
  recordedBy: { select: { name: true } },
  attachments: { orderBy: { createdAt: 'asc' } },
  payouts: { select: { id: true, trainerId: true, month: true, trainer: { select: { fullName: true } } } },
} satisfies Prisma.ExpenseInclude;
type ExpenseRow = Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>;

function toExpenseDto(e: ExpenseRow): ExpenseDto {
  const p = e.payouts[0];
  return {
    id: e.id,
    branch: e.branch,
    category: e.category,
    amount: moneyOut(e.amount),
    expenseDate: fromDbDate(e.expenseDate),
    vendor: e.vendor,
    method: e.method,
    reference: e.reference,
    notes: e.notes,
    recordedBy: e.recordedBy?.name ?? null,
    voidedAt: e.voidedAt?.toISOString() ?? null,
    voidReason: e.voidReason,
    payout: p ? { id: p.id, trainerId: p.trainerId, trainerName: p.trainer.fullName, month: fromDbDate(p.month).slice(0, 7) } : null,
    attachments: e.attachments.map((a) => ({ id: a.id, fileName: a.fileName, contentType: a.contentType, size: a.size, createdAt: a.createdAt.toISOString() })),
    createdAt: e.createdAt.toISOString(),
  };
}

function scope(ctx: OpContext, branchId?: string): Prisma.ExpenseWhereInput {
  if (branchId) {
    if (!canAccessBranch(ctx.auth, branchId)) throw forbidden('You do not work at this branch');
    return { branchId };
  }
  const visible = visibleBranchIds(ctx);
  return visible ? { branchId: { in: visible } } : {};
}

export async function listExpenses(db: Db, ctx: OpContext, q: ExpenseListQuery): Promise<ExpenseListDto> {
  if (q.from > q.to) throw badRequest('The start date is after the end date', { from: ['After the end date'] });
  const where: Prisma.ExpenseWhereInput = {
    ...scope(ctx, q.branchId),
    expenseDate: { gte: toDbDate(q.from), lte: toDbDate(q.to) },
    ...(q.categoryId && { categoryId: q.categoryId }),
    ...(!q.includeVoided && { voidedAt: null }),
    ...(q.q && {
      OR: [
        { vendor: { contains: q.q, mode: 'insensitive' } },
        { notes: { contains: q.q, mode: 'insensitive' } },
        { reference: { contains: q.q, mode: 'insensitive' } },
      ],
    }),
  };
  // Totals never include voided expenses, even when they are listed.
  const live = { ...where, voidedAt: null };
  const [items, total, byCategory, categories] = await Promise.all([
    db.expense.findMany({
      where,
      include: expenseInclude,
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    db.expense.count({ where }),
    db.expense.groupBy({ by: ['categoryId'], where: live, _sum: { amount: true }, _count: { _all: true } }),
    db.expenseCategory.findMany({ select: { id: true, name: true } }),
  ]);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const rows = byCategory
    .map((g) => ({ categoryId: g.categoryId, name: names.get(g.categoryId) ?? '—', total: moneyOut(g._sum.amount ?? 0) }))
    .sort((a, b) => Number(b.total) - Number(a.total));
  return {
    items: items.map(toExpenseDto),
    page: q.page,
    pageSize: q.pageSize,
    total,
    summary: {
      total: sumMoney(rows.map((r) => r.total)),
      count: byCategory.reduce((n, g) => n + g._count._all, 0),
      byCategory: rows,
    },
  };
}

async function loadExpense(db: Db, ctx: OpContext, id: string) {
  const e = await db.expense.findUnique({ where: { id }, include: expenseInclude });
  if (!e || !canAccessBranch(ctx.auth, e.branchId)) throw notFound('Expense');
  return e;
}

export async function getExpense(db: Db, ctx: OpContext, id: string) {
  return toExpenseDto(await loadExpense(db, ctx, id));
}

async function checkValues(db: Db, ctx: OpContext, v: ExpenseValues) {
  if (!canAccessBranch(ctx.auth, v.branchId)) throw forbidden('You do not work at this branch');
  if (v.expenseDate > ctx.today) throw badRequest('The date is in the future', { expenseDate: ['In the future'] });
  const c = await db.expenseCategory.findUnique({ where: { id: v.categoryId } });
  if (!c || !c.isActive) throw badRequest('Choose an active category', { categoryId: ['Not available'] });
  if (c.systemKey) throw badRequest(`"${c.name}" is filled in from trainer pay`, { categoryId: ['Record it from the trainer page'] });
}

function expenseData(v: ExpenseValues) {
  return {
    branchId: v.branchId,
    categoryId: v.categoryId,
    amount: v.amount,
    expenseDate: toDbDate(v.expenseDate),
    vendor: v.vendor,
    method: v.method,
    reference: v.reference,
    notes: v.notes,
  };
}

export async function createExpense(tx: TenantTx, ctx: OpContext, v: ExpenseValues) {
  await checkValues(tx, ctx, v);
  const e = await tx.expense.create({ data: { tenantId: ctx.tenantId, recordedById: ctx.userId, ...expenseData(v) }, include: expenseInclude });
  await audit(ctx.req, { action: 'expense.created', entityType: 'Expense', entityId: e.id, metadata: { amount: v.amount, categoryId: v.categoryId } }, tx);
  return toExpenseDto(e);
}

function assertEditable(e: ExpenseRow) {
  if (e.voidedAt) throw conflict('This expense is void', 'EXPENSE_VOID');
  if (e.payouts.length) throw conflict('This is trainer pay. Change it from the trainer page.', 'EXPENSE_IS_PAYOUT');
}

export async function updateExpense(tx: TenantTx, ctx: OpContext, id: string, v: ExpenseValues) {
  const before = await loadExpense(tx, ctx, id);
  assertEditable(before);
  await checkValues(tx, ctx, v);
  const after = await tx.expense.update({ where: { id }, data: expenseData(v), include: expenseInclude });
  const was = toExpenseDto(before);
  const now = toExpenseDto(after);
  const changed: string[] = (['amount', 'expenseDate', 'vendor', 'method', 'reference', 'notes'] as const).filter((k) => was[k] !== now[k]);
  if (was.branch.id !== now.branch.id) changed.push('branch');
  if (was.category.id !== now.category.id) changed.push('category');
  await audit(
    ctx.req,
    {
      action: 'expense.updated',
      entityType: 'Expense',
      entityId: id,
      metadata: {
        changed,
        before: { amount: was.amount, expenseDate: was.expenseDate, categoryId: was.category.id, branchId: was.branch.id },
        after: { amount: now.amount, expenseDate: now.expenseDate, categoryId: now.category.id, branchId: now.branch.id },
      },
    },
    tx,
  );
  return now;
}

export async function voidExpense(tx: TenantTx, ctx: OpContext, id: string, reason: string) {
  const e = await loadExpense(tx, ctx, id);
  assertEditable(e);
  const after = await tx.expense.update({
    where: { id },
    data: { voidedAt: new Date(), voidReason: reason, voidedById: ctx.userId },
    include: expenseInclude,
  });
  await audit(ctx.req, { action: 'expense.voided', entityType: 'Expense', entityId: id, metadata: { reason, amount: moneyOut(e.amount) } }, tx);
  return toExpenseDto(after);
}

// ------------------------------------------------------------------------------ attachments

/**
 * Stores a bill. The file is written before the row; if the row cannot be written the file is
 * removed again, so storage never holds a file the database does not know about for long.
 */
export async function addAttachment(db: TenantDb, ctx: OpContext, expenseId: string, raw: Buffer, fileName: string) {
  const e = await loadExpense(db, ctx, expenseId);
  assertEditable(e);
  if (e.attachments.length >= MAX_ATTACHMENTS_PER_EXPENSE) {
    throw badRequest(`At most ${MAX_ATTACHMENTS_PER_EXPENSE} files per expense`);
  }
  const { body, contentType } = prepareUpload(raw);
  const key = `${ctx.tenantId}/expenses/${randomUUID()}.${EXTENSION[contentType]}`;
  await storage.put(key, body);
  try {
    await db.$transaction(async (tx) => {
      const a = await tx.expenseAttachment.create({
        data: {
          tenantId: ctx.tenantId,
          expenseId,
          storageKey: key,
          fileName: cleanFileName(fileName, contentType),
          contentType,
          size: body.length,
          uploadedById: ctx.userId,
        },
      });
      await audit(ctx.req, { action: 'expense.attachment_added', entityType: 'Expense', entityId: expenseId, metadata: { attachmentId: a.id, size: body.length } }, tx);
    });
  } catch (err) {
    await storage.remove(key).catch(() => undefined);
    throw err;
  }
  return getExpense(db, ctx, expenseId);
}

export async function readAttachment(db: TenantDb, ctx: OpContext, expenseId: string, attachmentId: string) {
  await loadExpense(db, ctx, expenseId);
  const a = await db.expenseAttachment.findUnique({ where: { id: attachmentId } });
  if (!a || a.expenseId !== expenseId) throw notFound('File');
  const body = await storage.get(a.storageKey);
  if (!body) throw notFound('File');
  return { body, contentType: a.contentType, fileName: a.fileName };
}

export async function removeAttachment(db: TenantDb, ctx: OpContext, expenseId: string, attachmentId: string) {
  const e = await loadExpense(db, ctx, expenseId);
  assertEditable(e);
  const a = e.attachments.find((x) => x.id === attachmentId);
  if (!a) throw notFound('File');
  await db.$transaction(async (tx) => {
    await tx.expenseAttachment.delete({ where: { id: attachmentId } });
    await audit(ctx.req, { action: 'expense.attachment_removed', entityType: 'Expense', entityId: expenseId, metadata: { fileName: a.fileName } }, tx);
  });
  await storage.remove(a.storageKey).catch(() => undefined);
  return getExpense(db, ctx, expenseId);
}
