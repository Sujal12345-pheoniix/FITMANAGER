import {
  countdownLabel,
  memberArchiveSchema,
  memberConsentSchema,
  type MemberCommunicationDto,
  memberCreateSchema,
  memberListQuerySchema,
  memberSuspendSchema,
  memberUpdateSchema,
  saleSchema,
  uuidSchema,
  type MemberCreateResultDto,
  type SaleResultDto,
} from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { audit } from '../../core/audit';
import { canAccessBranch, requirePermission, tenantContext } from '../../core/auth';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors';
import { idempotentWrite, inTransaction, type TenantTx } from '../../core/idempotency';
import { toCsv } from '../../lib/csv';
import { toDbDate } from '../../lib/db-values';
import {
  assertMemberVisible,
  assertPermission,
  nextMemberCode,
  opContext,
  sellSubscription,
  type OpContext,
} from '../billing/billing.service';
import { emitMemberWelcome } from '../messaging/outbox';
import { inviteMemberToApp, setAppAccess } from '../portal/app-access';
import { completeRenewalRequest } from '../portal/requests.service';
import { z } from 'zod';
import { getMemberDetail, listMembers } from './members.service';

export const membersRouter = Router();

async function assertPhoneFree(tx: TenantTx, phone: string, exceptId?: string) {
  const other = await tx.member.findFirst({
    where: { phone, archivedAt: null, ...(exceptId && { id: { not: exceptId } }) },
    select: { memberCode: true, fullName: true },
  });
  if (other) {
    throw conflict(`${other.fullName} (${other.memberCode}) already uses this phone number`, 'PHONE_IN_USE', {
      phone: ['Already used by another member'],
    });
  }
}

function phoneTaken(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw conflict('Another member already uses this phone number', 'PHONE_IN_USE', { phone: ['Already in use'] });
  }
  throw err;
}

async function assertHomeBranch(tx: TenantTx, ctx: OpContext, branchId: string) {
  if (!canAccessBranch(ctx.auth, branchId)) {
    throw forbidden('You can only add members to your assigned branches');
  }
  const branch = await tx.branch.findUnique({ where: { id: branchId } });
  if (!branch?.isActive) throw badRequest('Choose an active branch', { homeBranchId: ['Branch is inactive'] });
}

membersRouter.get('/', requirePermission('members.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const query = memberListQuerySchema.parse(req.query);
  res.json(await listMembers(db, ctx, query));
});

membersRouter.get('/export', requirePermission('members.export'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const query = memberListQuerySchema.parse(req.query);
  const branches = new Map((await db.branch.findMany({ select: { id: true, name: true } })).map((b) => [b.id, b.name]));
  const rows: unknown[][] = [];
  const pageSize = 500;
  for (let page = 1; page <= 40; page++) {
    const batch = await listMembers(db, ctx, { ...query, page, pageSize });
    for (const m of batch.items) {
      rows.push([
        m.memberCode,
        m.fullName,
        m.phone,
        m.email ?? '',
        branches.get(m.homeBranchId) ?? '',
        m.joinedOn,
        m.status,
        m.current?.planName ?? '',
        m.current?.startDate ?? '',
        m.current?.effectiveEndDate ?? '',
        m.current ? countdownLabel(m.current.daysLeft) : '',
        m.totalDue,
      ]);
    }
    if (batch.items.length < pageSize) break;
  }
  await audit(req, {
    action: 'members.exported',
    entityType: 'Member',
    metadata: { rows: rows.length, filters: { ...query, page: undefined, pageSize: undefined } } as Prisma.InputJsonValue,
  });
  const csv = toCsv(
    ['Member ID', 'Name', 'Phone', 'Email', 'Branch', 'Joined', 'Status', 'Plan', 'Start', 'Expiry', 'Days left', 'Due'],
    rows,
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="members-${ctx.today}.csv"`);
  res.send(csv);
});

membersRouter.get('/:id', requirePermission('members.read'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  res.json(await getMemberDetail(db, ctx, uuidSchema.parse(req.params.id)));
});

/** Registers a member, optionally selling the first membership and taking a payment, atomically. */
membersRouter.post('/', requirePermission('members.write'), async (req, res) => {
  const ctx = opContext(req);
  const input = memberCreateSchema.parse(req.body);
  if (input.sale) assertPermission(ctx, 'subscriptions.sell');
  if (input.sale?.payment) assertPermission(ctx, 'payments.record');
  const joinedOn = input.joinedOn ?? ctx.today;
  if (joinedOn > ctx.today) throw badRequest('Registration date cannot be in the future', { joinedOn: ['Future date'] });

  await idempotentWrite<MemberCreateResultDto>(req, res, 'POST /members', async (tx) => {
    await assertHomeBranch(tx, ctx, input.homeBranchId);
    await assertPhoneFree(tx, input.phone);
    const memberCode = await nextMemberCode(tx, ctx.tenantId);
    const member = await tx.member
      .create({
        data: {
          tenantId: ctx.tenantId,
          memberCode,
          fullName: input.fullName,
          phone: input.phone,
          email: input.email ?? null,
          dateOfBirth: input.dateOfBirth ? toDbDate(input.dateOfBirth) : null,
          gender: input.gender ?? null,
          address: input.address,
          emergencyContactName: input.emergencyContactName,
          emergencyContactPhone: input.emergencyContactPhone ?? null,
          homeBranchId: input.homeBranchId,
          joinedOn: toDbDate(joinedOn),
          notes: input.notes,
          marketingOptIn: input.marketingOptIn,
          createdById: ctx.userId,
        },
      })
      .catch(phoneTaken);
    await audit(
      req,
      { action: 'member.created', entityType: 'Member', entityId: member.id, metadata: { memberCode, fullName: member.fullName } },
      tx,
    );
    const sale = input.sale ? await sellSubscription(tx, ctx, member, input.sale) : null;
    await emitMemberWelcome(tx, ctx, member.id);
    return { status: 201, body: { member: await getMemberDetail(tx, ctx, member.id), payment: sale?.payment ?? null } };
  });
});

membersRouter.patch('/:id', requirePermission('members.write'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = memberUpdateSchema.parse(req.body);
  const detail = await inTransaction(db, async (tx) => {
    const before = await tx.member.findUnique({ where: { id } });
    if (!before) throw notFound('Member');
    assertMemberVisible(ctx, before);
    if (input.homeBranchId !== undefined && input.homeBranchId !== before.homeBranchId) {
      await assertHomeBranch(tx, ctx, input.homeBranchId);
    }
    if (input.phone !== undefined && input.phone !== before.phone && !before.archivedAt) {
      await assertPhoneFree(tx, input.phone, id);
    }
    const data: Prisma.MemberUncheckedUpdateInput = {
      ...(input.fullName !== undefined && { fullName: input.fullName }),
      ...(input.phone !== undefined && { phone: input.phone }),
      ...(input.email !== undefined && { email: input.email }),
      ...(input.dateOfBirth !== undefined && {
        dateOfBirth: input.dateOfBirth ? toDbDate(input.dateOfBirth) : null,
      }),
      ...(input.gender !== undefined && { gender: input.gender }),
      ...(input.address !== undefined && { address: input.address }),
      ...(input.emergencyContactName !== undefined && { emergencyContactName: input.emergencyContactName }),
      ...(input.emergencyContactPhone !== undefined && { emergencyContactPhone: input.emergencyContactPhone }),
      ...(input.homeBranchId !== undefined && { homeBranchId: input.homeBranchId }),
      ...(input.notes !== undefined && { notes: input.notes }),
    };
    await tx.member.update({ where: { id }, data }).catch(phoneTaken);
    await audit(
      req,
      { action: 'member.updated', entityType: 'Member', entityId: id, metadata: { fields: Object.keys(data) } },
      tx,
    );
    return getMemberDetail(tx, ctx, id);
  });
  res.json(detail);
});

/** Which messages the member gets. Opting out of a channel stops reminders and receipts on it too. */
membersRouter.put('/:id/communication', requirePermission('members.write'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = memberConsentSchema.parse(req.body);
  const result = await inTransaction(db, async (tx) => {
    const before = await tx.member.findUnique({ where: { id } });
    if (!before) throw notFound('Member');
    assertMemberVisible(ctx, before);
    const now = new Date();
    // Keep the original opt-out time while the member stays opted out.
    const optOut = (allowed: boolean, prior: Date | null) => (allowed ? null : (prior ?? now));
    const updated = await tx.member.update({
      where: { id },
      data: {
        emailOptOutAt: optOut(input.email, before.emailOptOutAt),
        smsOptOutAt: optOut(input.sms, before.smsOptOutAt),
        whatsappOptOutAt: optOut(input.whatsapp, before.whatsappOptOutAt),
        marketingOptIn: input.marketing,
      },
    });
    await audit(
      req,
      { action: 'member.communication_updated', entityType: 'Member', entityId: id, metadata: { ...input } },
      tx,
    );
    return {
      email: updated.emailOptOutAt === null,
      sms: updated.smsOptOutAt === null,
      whatsapp: updated.whatsappOptOutAt === null,
      marketing: updated.marketingOptIn,
    } satisfies MemberCommunicationDto;
  });
  res.json(result);
});

/** Archive (soft delete). Refused while the member has a running membership or owes money. */
membersRouter.post('/:id/archive', requirePermission('members.archive'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { reason } = memberArchiveSchema.parse(req.body);
  const detail = await inTransaction(db, async (tx) => {
    const member = await tx.member.findUnique({ where: { id } });
    if (!member) throw notFound('Member');
    assertMemberVisible(ctx, member);
    if (member.archivedAt) throw badRequest('This member is already archived');
    const live = await tx.subscription.count({
      where: { memberId: id, state: 'ACTIVE', effectiveEndDate: { gte: toDbDate(ctx.today) } },
    });
    if (live > 0) {
      throw conflict('This member has a running or upcoming membership. Cancel it first.', 'MEMBER_HAS_LIVE_MEMBERSHIP');
    }
    const due = await tx.subscription.aggregate({ where: { memberId: id }, _sum: { amountDue: true } });
    if (due._sum.amountDue && due._sum.amountDue.greaterThan(0)) {
      throw conflict('This member still owes money. Collect or write off the balance first.', 'MEMBER_HAS_DUES');
    }
    await tx.member.update({ where: { id }, data: { archivedAt: new Date(), archivedReason: reason } });
    await audit(req, { action: 'member.archived', entityType: 'Member', entityId: id, metadata: { reason } }, tx);
    return getMemberDetail(tx, ctx, id);
  });
  res.json(detail);
});

membersRouter.post('/:id/restore', requirePermission('members.archive'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const detail = await inTransaction(db, async (tx) => {
    const member = await tx.member.findUnique({ where: { id } });
    if (!member) throw notFound('Member');
    assertMemberVisible(ctx, member);
    if (!member.archivedAt) throw badRequest('This member is not archived');
    await assertPhoneFree(tx, member.phone, id);
    await tx.member.update({ where: { id }, data: { archivedAt: null, archivedReason: null } }).catch(phoneTaken);
    await audit(req, { action: 'member.restored', entityType: 'Member', entityId: id }, tx);
    return getMemberDetail(tx, ctx, id);
  });
  res.json(detail);
});

membersRouter.post('/:id/suspension', requirePermission('members.archive'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = memberSuspendSchema.parse(req.body);
  const detail = await inTransaction(db, async (tx) => {
    const member = await tx.member.findUnique({ where: { id } });
    if (!member) throw notFound('Member');
    assertMemberVisible(ctx, member);
    if (input.suspended === (member.suspendedAt !== null)) {
      throw badRequest(input.suspended ? 'This member is already suspended' : 'This member is not suspended');
    }
    await tx.member.update({
      where: { id },
      data: input.suspended
        ? { suspendedAt: new Date(), suspendedReason: input.reason }
        : { suspendedAt: null, suspendedReason: null },
    });
    await audit(
      req,
      {
        action: input.suspended ? 'member.suspended' : 'member.unsuspended',
        entityType: 'Member',
        entityId: id,
        metadata: { reason: input.reason },
      },
      tx,
    );
    return getMemberDetail(tx, ctx, id);
  });
  res.json(detail);
});

/** Sells a membership to an existing member: a renewal (early or late) or a first membership. */
membersRouter.post('/:id/subscriptions', requirePermission('subscriptions.sell'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = saleSchema.parse(req.body);
  // Selling from the requests queue closes the member's renewal request in the same transaction.
  const { renewalRequestId } = renewalLinkSchema.parse(req.body);
  if (input.payment) assertPermission(ctx, 'payments.record');
  await idempotentWrite<SaleResultDto>(req, res, `POST /members/${id}/subscriptions`, async (tx) => {
    const member = await tx.member.findUnique({ where: { id } });
    if (!member) throw notFound('Member');
    assertMemberVisible(ctx, member);
    if (member.suspendedAt) throw badRequest('This member is suspended. Lift the suspension first.');
    const sale = await sellSubscription(tx, ctx, member, input);
    if (renewalRequestId) await completeRenewalRequest(tx, ctx, renewalRequestId, member.id, sale.subscription);
    return { status: 201, body: sale };
  });
});

const renewalLinkSchema = z.object({ renewalRequestId: uuidSchema.optional() });

// ------------------------------------------------------------------------------ member app access

/** Invites the member to the app by email, or sends the invite again. Returns the link for staff to share. */
membersRouter.post('/:id/app-invite', requirePermission('members.write'), async (req, res) => {
  const ctx = opContext(req);
  res.status(201).json(await inviteMemberToApp(ctx, uuidSchema.parse(req.params.id)));
});

const appAccessSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().trim().min(3, 'Give a reason (at least 3 characters)').max(500),
});

/** Switches the member's app login off (signing them out) or back on. */
membersRouter.put('/:id/app-access', requirePermission('members.write'), async (req, res) => {
  const ctx = opContext(req);
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = appAccessSchema.parse(req.body);
  res.json(await inTransaction(db, (tx) => setAppAccess(tx, ctx, id, input.enabled, input.reason)));
});
