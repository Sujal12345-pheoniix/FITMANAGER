/**
 * Runs a queued member import (in the worker). Rows are validated again here, checked against
 * members already in the gym, and created in batches: one round trip reserves the member codes,
 * one inserts the batch. Imported members get no welcome message; staff decide when to contact them.
 */
import { type ImportProblem, readMemberImport, todayIn } from '@fitmanager/shared';
import { Prisma } from '@prisma/client';
import { logger } from '../../core/logger';
import { prisma } from '../../core/prisma';
import { tenantDb } from '../../core/tenant-db';
import { toDbDate } from '../../lib/db-values';

const BATCH = 200;
/** The report keeps this many problems; the counts stay exact. */
const MAX_REPORTED = 500;

export async function processImportJob(importJobId: string): Promise<void> {
  const head = await prisma.importJob.findUnique({ where: { id: importJobId }, select: { tenantId: true } });
  if (!head) return;
  const db = tenantDb(head.tenantId);
  const claimed = await db.importJob.updateMany({
    where: { id: importJobId, status: 'QUEUED' },
    data: { status: 'RUNNING', startedAt: new Date() },
  });
  if (claimed.count !== 1) return;
  const job = await db.importJob.findUniqueOrThrow({ where: { id: importJobId } });

  try {
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: job.tenantId }, select: { timezone: true } });
    const branch = await db.branch.findUnique({ where: { id: job.branchId }, select: { isActive: true } });
    if (!branch?.isActive) throw new Error('The chosen branch is no longer active');

    const read = readMemberImport(job.csv ?? '', todayIn(tenant.timezone));
    if (read.fileProblems.length) throw new Error(read.fileProblems.join('; '));
    const problems: ImportProblem[] = [...read.problems];
    const today = todayIn(tenant.timezone);
    let created = 0;

    for (let i = 0; i < read.members.length; i += BATCH) {
      const batch = read.members.slice(i, i + BATCH);
      const taken = new Set(
        (
          await db.member.findMany({
            where: { phone: { in: batch.map((m) => m.phone) }, archivedAt: null },
            select: { phone: true },
          })
        ).map((m) => m.phone),
      );
      const fresh = batch.filter((m) => {
        if (!taken.has(m.phone)) return true;
        problems.push({ row: m.row, field: 'Phone', message: 'A member with this phone number already exists' });
        return false;
      });
      if (fresh.length === 0) continue;

      try {
        created += await db.$transaction(async (tx) => {
          const [{ seq }] = (await tx.$queryRaw<{ seq: number }[]>`
            UPDATE "Tenant" SET "memberSeq" = "memberSeq" + ${fresh.length}
            WHERE "id" = ${job.tenantId}::uuid RETURNING "memberSeq" AS seq`) as [{ seq: number }];
          const first = seq - fresh.length + 1;
          const res = await tx.member.createMany({
            data: fresh.map((m, k) => ({
              tenantId: job.tenantId,
              memberCode: `M${String(first + k).padStart(5, '0')}`,
              fullName: m.fullName,
              phone: m.phone,
              email: m.email,
              dateOfBirth: m.dateOfBirth ? toDbDate(m.dateOfBirth) : null,
              gender: m.gender,
              address: m.address,
              emergencyContactName: m.emergencyContactName,
              emergencyContactPhone: m.emergencyContactPhone,
              homeBranchId: job.branchId,
              joinedOn: toDbDate(m.joinedOn ?? today),
              notes: m.notes,
              marketingOptIn: m.marketingOptIn,
              importJobId: job.id,
              createdById: job.createdById,
            })),
          });
          return res.count;
        });
      } catch (err) {
        // Someone registered one of these phone numbers meanwhile: fall back to one row at a time.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
        for (const m of fresh) {
          try {
            await db.$transaction(async (tx) => {
              const [{ seq }] = (await tx.$queryRaw<{ seq: number }[]>`
                UPDATE "Tenant" SET "memberSeq" = "memberSeq" + 1
                WHERE "id" = ${job.tenantId}::uuid RETURNING "memberSeq" AS seq`) as [{ seq: number }];
              await tx.member.create({
                data: {
                  tenantId: job.tenantId,
                  memberCode: `M${String(seq).padStart(5, '0')}`,
                  fullName: m.fullName,
                  phone: m.phone,
                  email: m.email,
                  dateOfBirth: m.dateOfBirth ? toDbDate(m.dateOfBirth) : null,
                  gender: m.gender,
                  address: m.address,
                  emergencyContactName: m.emergencyContactName,
                  emergencyContactPhone: m.emergencyContactPhone,
                  homeBranchId: job.branchId,
                  joinedOn: toDbDate(m.joinedOn ?? today),
                  notes: m.notes,
                  marketingOptIn: m.marketingOptIn,
                  importJobId: job.id,
                  createdById: job.createdById,
                },
              });
            });
            created += 1;
          } catch (rowErr) {
            if (rowErr instanceof Prisma.PrismaClientKnownRequestError && rowErr.code === 'P2002') {
              problems.push({ row: m.row, field: 'Phone', message: 'A member with this phone number already exists' });
            } else throw rowErr;
          }
        }
      }
      // Progress, so the screen can show it while a large file runs.
      await db.importJob.update({ where: { id: job.id }, data: { createdRows: created } });
    }

    problems.sort((a, b) => a.row - b.row);
    const skippedRows = new Set(problems.map((p) => p.row)).size;
    await db.$transaction([
      db.importJob.update({
        where: { id: job.id },
        data: {
          status: 'COMPLETED',
          totalRows: read.totalRows,
          createdRows: created,
          skippedRows,
          errors: problems.slice(0, MAX_REPORTED) as unknown as Prisma.InputJsonValue,
          csv: null,
          finishedAt: new Date(),
        },
      }),
      db.auditLog.create({
        data: {
          tenantId: job.tenantId,
          actorUserId: job.createdById,
          action: 'members.imported',
          entityType: 'ImportJob',
          entityId: job.id,
          metadata: { fileName: job.fileName, totalRows: read.totalRows, created, skipped: skippedRows },
        },
      }),
    ]);
  } catch (err) {
    const message = (err as Error).message.slice(0, 1000);
    logger.error({ err, importJobId }, 'member import failed');
    await db.importJob
      .update({ where: { id: job.id }, data: { status: 'FAILED', error: message, csv: null, finishedAt: new Date() } })
      .catch(() => undefined);
  }
}

/**
 * Imports queued while Redis was unavailable, or whose job was lost. An import left RUNNING by
 * a crashed worker is closed as FAILED (uploading the file again is safe: existing phones are skipped).
 */
export async function findStrandedImports(olderThanMs: number): Promise<string[]> {
  await prisma.importJob.updateMany({
    where: { status: 'RUNNING', startedAt: { lt: new Date(Date.now() - 30 * 60 * 1000) } },
    data: {
      status: 'FAILED',
      error: 'The import was interrupted. Upload the file again: members already created will be skipped.',
      csv: null,
      finishedAt: new Date(),
    },
  });
  const rows = await prisma.importJob.findMany({
    where: { status: 'QUEUED', createdAt: { lt: new Date(Date.now() - olderThanMs) } },
    select: { id: true },
    take: 20,
  });
  return rows.map((r) => r.id);
}
