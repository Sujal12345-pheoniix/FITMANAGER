import { staffInviteSchema, staffUpdateSchema, uuidSchema } from '@fitmanager/shared';
import { Router } from 'express';
import { requirePermission, tenantContext } from '../../core/auth';
import * as service from './staff.service';

export const staffRouter = Router();

staffRouter.get('/', requirePermission('staff.read'), async (req, res) => {
  res.json({ items: await service.listStaff(tenantContext(req)) });
});

staffRouter.post('/invite', requirePermission('staff.manage'), async (req, res) => {
  const input = staffInviteSchema.parse(req.body);
  res.status(201).json(await service.inviteStaff(req, tenantContext(req), input));
});

staffRouter.get('/:id', requirePermission('staff.read'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  res.json(await service.staffDetail(tenantContext(req), id));
});

staffRouter.post('/:id/sign-out', requirePermission('staff.manage'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  res.json(await service.signOutEverywhere(req, tenantContext(req), id));
});

staffRouter.patch('/:id', requirePermission('staff.manage'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  const input = staffUpdateSchema.parse(req.body);
  res.json(await service.updateStaff(req, tenantContext(req), id, input));
});

staffRouter.post('/:id/resend-invite', requirePermission('staff.manage'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  res.json(await service.resendInvite(req, tenantContext(req), id));
});
