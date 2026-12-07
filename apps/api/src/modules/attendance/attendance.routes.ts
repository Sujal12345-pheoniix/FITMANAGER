import {
  attendanceListQuerySchema,
  attendanceStatsQuerySchema,
  checkInSchema,
  checkInSearchQuerySchema,
  eligibilityQuerySchema,
  uuidSchema,
  voidSchema,
} from '@fitmanager/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, tenantContext } from '../../core/auth';
import { inTransaction } from '../../core/idempotency';
import { opContext } from '../billing/billing.service';
import {
  attendanceStats,
  checkIn,
  checkOut,
  eligibility,
  listVisits,
  memberAttendance,
  memberCard,
  presentNow,
  reissueCard,
  searchForDesk,
} from './attendance.service';

export const attendanceRouter = Router();

const branchQuery = z.object({ branchId: z.uuid().optional() });

/** Members inside right now (visits open within the auto check-out window). */
attendanceRouter.get('/present', requirePermission('attendance.read'), async (req, res) => {
  const { branchId } = branchQuery.parse(req.query);
  res.json(await presentNow(tenantContext(req).db, opContext(req), branchId));
});

attendanceRouter.get('/search', requirePermission('attendance.mark'), async (req, res) => {
  const q = checkInSearchQuerySchema.parse(req.query);
  res.json({ items: await searchForDesk(tenantContext(req).db, opContext(req), q.q, q.branchId) });
});

/** Whether a member (or the holder of a scanned card) may enter. Changes nothing. */
attendanceRouter.get('/eligibility', requirePermission('attendance.mark'), async (req, res) => {
  const q = eligibilityQuerySchema.parse(req.query);
  res.json(await eligibility(tenantContext(req).db, opContext(req), q));
});

attendanceRouter.post('/check-ins', requirePermission('attendance.mark'), async (req, res) => {
  const ctx = opContext(req);
  const input = checkInSchema.parse(req.body);
  const result = await inTransaction(tenantContext(req).db, (tx) => checkIn(tx, ctx, input));
  res.status(201).json(result);
});

attendanceRouter.post('/check-ins/:id/check-out', requirePermission('attendance.mark'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  res.json(await inTransaction(tenantContext(req).db, (tx) => checkOut(tx, ctx, id)));
});

attendanceRouter.get('/check-ins', requirePermission('attendance.read'), async (req, res) => {
  const q = attendanceListQuerySchema.parse(req.query);
  res.json(await listVisits(tenantContext(req).db, opContext(req), q));
});

attendanceRouter.get('/stats', requirePermission('attendance.read'), async (req, res) => {
  const q = attendanceStatsQuerySchema.parse(req.query);
  res.json(await attendanceStats(opContext(req), q));
});

attendanceRouter.get('/members/:id', requirePermission('attendance.read', 'members.read'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  res.json(await memberAttendance(tenantContext(req).db, opContext(req), id));
});

/** The printable check-in card. Anyone holding the QR can check in as this member. */
attendanceRouter.get('/members/:id/card', requirePermission('members.write'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  res.set('Cache-Control', 'no-store');
  res.json(await memberCard(tenantContext(req).db, opContext(req), id));
});

attendanceRouter.post('/members/:id/card/reissue', requirePermission('members.write'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { reason } = voidSchema.parse(req.body);
  const db = tenantContext(req).db;
  await inTransaction(db, (tx) => reissueCard(tx, ctx, id, reason));
  res.set('Cache-Control', 'no-store');
  res.json(await memberCard(db, ctx, id));
});
