/**
 * /api/v1/requests — the staff queue for member-app requests. A renewal request is completed by
 * selling the membership (POST /members/:id/subscriptions with renewalRequestId), so money is
 * always taken at the desk.
 */
import {
  renewalListQuerySchema,
  renewalRequestDeclineSchema,
  SUPPORT_STATUSES,
  supportListQuerySchema,
  supportReplySchema,
  uuidSchema,
} from '@fitmanager/shared';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission, tenantContext } from '../../core/auth';
import { forbidden } from '../../core/errors';
import { idempotentWrite } from '../../core/idempotency';
import { opContext } from '../billing/billing.service';
import * as requests from './requests.service';

export const requestsRouter = Router();

/** The nav badge. Counts only what the user may handle. */
requestsRouter.get('/summary', requireAuth, async (req, res) => {
  const ctx = opContext(req);
  const p = ctx.auth.permissions;
  if (!p.has('subscriptions.read') && !p.has('support.manage')) throw forbidden();
  res.json(await requests.requestsSummary(tenantContext(req).db, ctx));
});

requestsRouter.get('/renewals', requirePermission('subscriptions.read'), async (req, res) => {
  const { status } = renewalListQuerySchema.parse(req.query);
  res.json(await requests.listRenewalRequests(tenantContext(req).db, opContext(req), status));
});

requestsRouter.post('/renewals/:id/decline', requirePermission('subscriptions.sell'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { reason } = renewalRequestDeclineSchema.parse(req.body);
  await idempotentWrite(req, res, `POST /requests/renewals/${id}/decline`, async (tx) => ({
    status: 200,
    body: await requests.declineRenewalRequest(tx, ctx, id, reason),
  }));
});

requestsRouter.get('/support', requirePermission('support.manage'), async (req, res) => {
  const { status } = supportListQuerySchema.parse(req.query);
  res.json(await requests.listSupportTickets(tenantContext(req).db, opContext(req), status));
});

requestsRouter.get('/support/:id', requirePermission('support.manage'), async (req, res) => {
  res.json(await requests.supportTicketForStaff(tenantContext(req).db, opContext(req), uuidSchema.parse(req.params.id)));
});

requestsRouter.post('/support/:id/messages', requirePermission('support.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = supportReplySchema.parse(req.body);
  await idempotentWrite(req, res, `POST /requests/support/${id}/messages`, async (tx) => ({
    status: 201,
    body: await requests.staffSupportReply(tx, ctx, id, input),
  }));
});

const statusSchema = z.object({ status: z.enum(SUPPORT_STATUSES) });

requestsRouter.put('/support/:id/status', requirePermission('support.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { status } = statusSchema.parse(req.body);
  await idempotentWrite(req, res, `PUT /requests/support/${id}/status`, async (tx) => ({
    status: 200,
    body: await requests.setSupportStatus(tx, ctx, id, status),
  }));
});
