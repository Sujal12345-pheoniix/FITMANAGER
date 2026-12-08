/**
 * /api/v1/me — the member app. Members only (portal.self); every route works on the signed-in
 * member's own data and takes no member ID.
 */
import {
  memberPreferencesSchema,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
  renewalRequestCreateSchema,
  supportReplySchema,
  supportTicketCreateSchema,
  uuidSchema,
} from '@fitmanager/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, tenantContext } from '../../core/auth';
import { idempotentWrite, inTransaction } from '../../core/idempotency';
import { loadReceipt } from '../payments/payments.routes';
import * as portal from './portal.service';

export const portalRouter = Router();
portalRouter.use(requirePermission('portal.self'));

async function ctxOf(req: Parameters<typeof tenantContext>[0]) {
  const { db } = tenantContext(req);
  return { db, pc: await portal.portalContext(req, db) };
}

portalRouter.get('/home', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.memberHome(db, pc));
});

/** The rotating check-in code. Not cached: every code is good for about a minute. */
portalRouter.get('/card-code', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.setHeader('Cache-Control', 'no-store');
  res.json(await portal.cardCode(db, pc));
});

portalRouter.get('/memberships', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.memberships(db, pc));
});

portalRouter.get('/payments', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.payments(db, pc));
});

portalRouter.get('/payments/:id/receipt', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await loadReceipt(db, pc, uuidSchema.parse(req.params.id), pc.memberId));
});

portalRouter.get('/visits', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.visits(db, pc));
});

portalRouter.get('/training', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.training(db, pc));
});

portalRouter.get('/plans', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.plans(db, pc));
});

// ------------------------------------------------------------------------------ renewal requests

portalRouter.get('/renewal-requests', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.renewalRequests(db, pc));
});

portalRouter.post('/renewal-requests', async (req, res) => {
  const { pc } = await ctxOf(req);
  const input = renewalRequestCreateSchema.parse(req.body);
  await idempotentWrite(req, res, 'POST /me/renewal-requests', async (tx) => ({
    status: 201,
    body: await portal.requestRenewal(tx, pc, input),
  }));
});

portalRouter.post('/renewal-requests/:id/cancel', async (req, res) => {
  const { pc } = await ctxOf(req);
  const id = uuidSchema.parse(req.params.id);
  await idempotentWrite(req, res, `POST /me/renewal-requests/${id}/cancel`, async (tx) => ({
    status: 200,
    body: await portal.cancelRenewalRequest(tx, pc, id),
  }));
});

// ------------------------------------------------------------------------------ support

portalRouter.get('/support', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.supportTickets(db, pc));
});

portalRouter.post('/support', async (req, res) => {
  const { pc } = await ctxOf(req);
  const input = supportTicketCreateSchema.parse(req.body);
  await idempotentWrite(req, res, 'POST /me/support', async (tx) => ({
    status: 201,
    body: await portal.createSupportTicket(tx, pc, input),
  }));
});

portalRouter.get('/support/:id', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.supportTicket(db, pc, uuidSchema.parse(req.params.id)));
});

portalRouter.post('/support/:id/messages', async (req, res) => {
  const { pc } = await ctxOf(req);
  const id = uuidSchema.parse(req.params.id);
  // Members cannot close a request: only the message is read.
  const { message } = supportReplySchema.parse(req.body);
  await idempotentWrite(req, res, `POST /me/support/${id}/messages`, async (tx) => ({
    status: 201,
    body: await portal.memberSupportReply(tx, pc, id, message),
  }));
});

// ------------------------------------------------------------------------------ notifications

portalRouter.get('/notifications', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.notifications(db, pc));
});

const markReadSchema = z.object({ ids: z.array(uuidSchema).min(1).max(100).optional() });

/** Marks the given notifications read, or all when no IDs are given. */
portalRouter.post('/notifications/read', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  const { ids } = markReadSchema.parse(req.body ?? {});
  res.json({ updated: await portal.markNotificationsRead(db, pc, ids) });
});

// ------------------------------------------------------------------------------ profile and devices

portalRouter.get('/profile', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  res.json(await portal.profile(db, pc));
});

portalRouter.put('/preferences', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  const input = memberPreferencesSchema.parse(req.body);
  res.json(await inTransaction(db, (tx) => portal.updatePreferences(tx, pc, input)));
});

portalRouter.post('/push-subscriptions', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  const input = pushSubscriptionSchema.parse(req.body);
  await portal.addPushSubscription(db, pc, input, req.get('user-agent') ?? '');
  res.status(204).end();
});

portalRouter.delete('/push-subscriptions', async (req, res) => {
  const { db, pc } = await ctxOf(req);
  const { endpoint } = pushUnsubscribeSchema.parse(req.body);
  await portal.removePushSubscription(db, pc, endpoint);
  res.status(204).end();
});
