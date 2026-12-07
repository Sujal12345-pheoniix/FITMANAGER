import {
  assignmentCreateSchema,
  assignmentEndSchema,
  payoutSchema,
  trainerSchema,
  trainerSessionsQuerySchema,
  trainerShiftsSchema,
  trainerStatusSchema,
  trainingSessionSchema,
  uuidSchema,
  voidSchema,
} from '@fitmanager/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, tenantContext } from '../../core/auth';
import { idempotentWrite, inTransaction } from '../../core/idempotency';
import { opContext } from '../billing/billing.service';
import {
  assignMember,
  createTrainer,
  endAssignment,
  listTrainers,
  logSession,
  memberAssignments,
  payStatement,
  recordPayout,
  replaceShifts,
  setTrainerActive,
  trainerAssignments,
  trainerDetail,
  trainerSessions,
  updateSession,
  updateTrainer,
  voidPayout,
} from './trainers.service';

export const trainersRouter = Router();

const listQuery = z.object({ includeInactive: z.enum(['true', 'false']).optional() });
const historyQuery = z.object({ history: z.enum(['true', 'false']).optional() });

trainersRouter.get('/', requirePermission('trainers.read'), async (req, res) => {
  const q = listQuery.parse(req.query);
  res.json({ items: await listTrainers(tenantContext(req).db, opContext(req), q.includeInactive === 'true') });
});

trainersRouter.post('/', requirePermission('trainers.manage'), async (req, res) => {
  const ctx = opContext(req);
  const input = trainerSchema.parse(req.body);
  const { db } = tenantContext(req);
  const id = await inTransaction(db, (tx) => createTrainer(tx, ctx, input));
  res.status(201).json(await trainerDetail(db, ctx, id));
});

/** A member's trainers, current first. */
trainersRouter.get('/assignments/member/:memberId', requirePermission('trainers.read', 'members.read'), async (req, res) => {
  const memberId = uuidSchema.parse(req.params.memberId);
  res.json({ items: await memberAssignments(tenantContext(req).db, memberId) });
});

trainersRouter.post('/assignments/:id/end', requirePermission('trainers.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { endDate } = assignmentEndSchema.parse(req.body ?? {});
  res.json(await inTransaction(tenantContext(req).db, (tx) => endAssignment(tx, ctx, id, endDate)));
});

trainersRouter.patch('/sessions/:id', requirePermission('trainers.sessions'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = trainingSessionSchema.parse(req.body);
  res.json(await inTransaction(tenantContext(req).db, (tx) => updateSession(tx, ctx, id, input)));
});

trainersRouter.post('/payouts/:id/void', requirePermission('trainers.manage', 'expenses.manage', 'finance.view'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { reason } = voidSchema.parse(req.body);
  await inTransaction(tenantContext(req).db, (tx) => voidPayout(tx, ctx, id, reason));
  res.status(204).end();
});

trainersRouter.get('/:id', requirePermission('trainers.read'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  res.json(await trainerDetail(tenantContext(req).db, opContext(req), id));
});

trainersRouter.put('/:id', requirePermission('trainers.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = trainerSchema.parse(req.body);
  const { db } = tenantContext(req);
  await inTransaction(db, (tx) => updateTrainer(tx, ctx, id, input));
  res.json(await trainerDetail(db, ctx, id));
});

trainersRouter.post('/:id/status', requirePermission('trainers.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { isActive } = trainerStatusSchema.parse(req.body);
  const { db } = tenantContext(req);
  await inTransaction(db, (tx) => setTrainerActive(tx, ctx, id, isActive));
  res.json(await trainerDetail(db, ctx, id));
});

trainersRouter.put('/:id/shifts', requirePermission('trainers.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = trainerShiftsSchema.parse(req.body);
  const { db } = tenantContext(req);
  await inTransaction(db, (tx) => replaceShifts(tx, ctx, id, input));
  res.json(await trainerDetail(db, ctx, id));
});

trainersRouter.get('/:id/assignments', requirePermission('trainers.read'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  const q = historyQuery.parse(req.query);
  res.json({ items: await trainerAssignments(tenantContext(req).db, id, q.history === 'true') });
});

trainersRouter.post('/:id/assignments', requirePermission('trainers.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = assignmentCreateSchema.parse(req.body);
  res.status(201).json(await inTransaction(tenantContext(req).db, (tx) => assignMember(tx, ctx, id, input)));
});

trainersRouter.get('/:id/sessions', requirePermission('trainers.read'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  const { month } = trainerSessionsQuerySchema.parse(req.query);
  res.json({ items: await trainerSessions(tenantContext(req).db, opContext(req), id, month) });
});

trainersRouter.post('/:id/sessions', requirePermission('trainers.sessions'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = trainingSessionSchema.parse(req.body);
  res.status(201).json(await inTransaction(tenantContext(req).db, (tx) => logSession(tx, ctx, id, input)));
});

trainersRouter.get('/:id/pay', requirePermission('trainers.manage', 'finance.view'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  const { month } = trainerSessionsQuerySchema.parse(req.query);
  res.json(await payStatement(tenantContext(req).db, id, month));
});

/** Records the month's pay as an expense. Money write: Idempotency-Key supported. */
trainersRouter.post('/:id/payouts', requirePermission('trainers.manage', 'expenses.manage', 'finance.view'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = payoutSchema.parse(req.body);
  await idempotentWrite(req, res, `trainer-payout:${id}`, async (tx) => ({ status: 201, body: await recordPayout(tx, ctx, id, input) }));
});
