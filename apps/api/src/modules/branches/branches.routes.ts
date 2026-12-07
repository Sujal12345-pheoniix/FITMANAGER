import {
  branchCreateSchema,
  branchUpdateSchema,
  hasAllBranchAccess,
  uuidSchema,
  type BranchDto,
} from '@fitmanager/shared';
import type { Branch } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../core/audit';
import { canAccessBranch, requirePermission, tenantContext } from '../../core/auth';
import { badRequest, conflict, notFound } from '../../core/errors';

export const branchesRouter = Router();

export function toBranchDto(b: Branch): BranchDto {
  return {
    id: b.id,
    name: b.name,
    code: b.code,
    address: b.address,
    phone: b.phone,
    timezone: b.timezone,
    isActive: b.isActive,
    createdAt: b.createdAt.toISOString(),
  };
}

function uniqueViolation(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    const target = String((err.meta?.target as string[] | undefined)?.join(',') ?? '');
    if (target.includes('code')) {
      throw conflict('Another branch already uses this code', 'BRANCH_CODE_TAKEN', {
        code: ['Already in use'],
      });
    }
    throw conflict('Another branch already has this name', 'BRANCH_NAME_TAKEN', {
      name: ['Already in use'],
    });
  }
  throw err;
}

branchesRouter.get('/', requirePermission('branches.read'), async (req, res) => {
  const { auth, db } = tenantContext(req);
  const { includeInactive } = z
    .object({ includeInactive: z.enum(['true', 'false']).optional() })
    .parse(req.query);
  const owner = hasAllBranchAccess(auth.role);
  const branches = await db.branch.findMany({
    where: owner
      ? includeInactive === 'true'
        ? {}
        : { isActive: true }
      : { id: { in: auth.branches.map((b) => b.id) }, isActive: true },
    orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
  });
  res.json({ items: branches.map(toBranchDto) });
});

branchesRouter.get('/:id', requirePermission('branches.read'), async (req, res) => {
  const { auth, db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const branch = await db.branch.findUnique({ where: { id } });
  if (!branch || (!hasAllBranchAccess(auth.role) && !canAccessBranch(auth, id))) {
    throw notFound('Branch');
  }
  res.json(toBranchDto(branch));
});

branchesRouter.post('/', requirePermission('branches.manage'), async (req, res) => {
  const { db, tenantId } = tenantContext(req);
  const input = branchCreateSchema.parse(req.body);
  const branch = await db.branch
    .create({
      data: {
        tenantId,
        name: input.name,
        code: input.code,
        address: input.address,
        phone: input.phone ?? null,
        timezone: input.timezone ?? null,
      },
    })
    .catch(uniqueViolation);
  await audit(req, { action: 'branch.created', entityType: 'Branch', entityId: branch.id, metadata: input });
  res.status(201).json(toBranchDto(branch));
});

branchesRouter.patch('/:id', requirePermission('branches.manage'), async (req, res) => {
  const { db } = tenantContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = branchUpdateSchema.parse(req.body);
  const before = await db.branch.findUnique({ where: { id } });
  if (!before) throw notFound('Branch');

  if (input.isActive === false && before.isActive) {
    const active = await db.branch.count({ where: { isActive: true } });
    if (active <= 1) throw badRequest('A gym needs at least one active branch');
  }

  const branch = await db.branch
    .update({
      where: { id },
      data: {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.code !== undefined && { code: input.code }),
        ...(input.address !== undefined && { address: input.address }),
        ...(input.phone !== undefined && { phone: input.phone ?? null }),
        ...(input.timezone !== undefined && { timezone: input.timezone ?? null }),
        ...(input.isActive !== undefined && { isActive: input.isActive }),
      },
    })
    .catch(uniqueViolation);
  await audit(req, {
    action: 'branch.updated',
    entityType: 'Branch',
    entityId: id,
    metadata: { before: toBranchDto(before), after: toBranchDto(branch) } as unknown as Prisma.InputJsonValue,
  });
  res.json(toBranchDto(branch));
});
