/**
 * Member CSV imports. The upload is checked at once (columns, row count) and queued; the worker
 * validates every row and writes a report. Rows with problems are skipped, never half-imported.
 */
import { type ImportJobDto, memberImportSchema, readMemberImport, uuidSchema } from '@fitmanager/shared';
import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { audit } from '../../core/audit';
import { canAccessBranch, requirePermission, tenantContext } from '../../core/auth';
import { isTest } from '../../core/config';
import { badRequest, forbidden, notFound } from '../../core/errors';
import { logger } from '../../core/logger';
import { enqueueImport } from '../../core/queue';
import { opContext } from '../billing/billing.service';
import { processImportJob } from './import';

export const importsRouter = Router();

const jobInclude = {
  tenant: { select: { branches: { select: { id: true, name: true } } } },
  createdBy: { select: { name: true } },
} satisfies Prisma.ImportJobInclude;
type JobRow = Prisma.ImportJobGetPayload<{ include: typeof jobInclude }>;

function toDto(j: JobRow): ImportJobDto {
  const branch = j.tenant.branches.find((b) => b.id === j.branchId);
  return {
    id: j.id,
    fileName: j.fileName,
    branch: { id: j.branchId, name: branch?.name ?? '' },
    status: j.status,
    totalRows: j.totalRows,
    createdRows: j.createdRows,
    skippedRows: j.skippedRows,
    problems: (j.errors as ImportJobDto['problems'] | null) ?? [],
    error: j.error,
    createdBy: j.createdBy?.name ?? null,
    createdAt: j.createdAt.toISOString(),
    finishedAt: j.finishedAt?.toISOString() ?? null,
  };
}

importsRouter.get('/', requirePermission('members.import'), async (req, res) => {
  const { db } = tenantContext(req);
  const rows = await db.importJob.findMany({ include: jobInclude, orderBy: { createdAt: 'desc' }, take: 20 });
  res.json(rows.map(toDto));
});

importsRouter.get('/:id', requirePermission('members.import'), async (req, res) => {
  const { db } = tenantContext(req);
  const job = await db.importJob.findUnique({ where: { id: uuidSchema.parse(req.params.id) }, include: jobInclude });
  if (!job) throw notFound('Import');
  res.json(toDto(job));
});

importsRouter.post('/', requirePermission('members.import'), async (req, res) => {
  const ctx = opContext(req);
  const { db, tenantId, auth } = tenantContext(req);
  const input = memberImportSchema.parse(req.body);
  if (!canAccessBranch(auth, input.branchId)) throw forbidden('You can only add members to your assigned branches');
  const branch = await db.branch.findUnique({ where: { id: input.branchId } });
  if (!branch?.isActive) throw badRequest('Choose an active branch', { branchId: ['Branch is inactive'] });

  // Fail fast on file-level problems; row problems go in the report.
  const check = readMemberImport(input.csv, ctx.today);
  if (check.fileProblems.length) throw badRequest(check.fileProblems.join('. '), { csv: check.fileProblems });

  const job = await db.importJob.create({
    data: { tenantId, fileName: input.fileName, branchId: input.branchId, csv: input.csv, totalRows: check.totalRows, createdById: auth.user.id },
    include: jobInclude,
  });
  await audit(req, {
    action: 'members.import_started',
    entityType: 'ImportJob',
    entityId: job.id,
    metadata: { fileName: input.fileName, rows: check.totalRows },
  });

  const queued = await enqueueImport(job.id);
  if (!queued && !isTest) {
    // No queue (Redis not configured or down): run it in this process rather than leave it waiting.
    setImmediate(() => {
      processImportJob(job.id).catch((err) => logger.error({ err, importJobId: job.id }, 'inline import failed'));
    });
  }
  res.status(202).json(toDto(job));
});
