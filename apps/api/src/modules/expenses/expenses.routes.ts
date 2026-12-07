import {
  expenseCategorySchema,
  expenseCategoryUpdateSchema,
  expenseListQuerySchema,
  expenseSchema,
  MAX_ATTACHMENT_BYTES,
  uuidSchema,
  voidSchema,
} from '@fitmanager/shared';
import express, { Router } from 'express';
import { requirePermission, tenantContext } from '../../core/auth';
import { AppError, badRequest } from '../../core/errors';
import { idempotentWrite, inTransaction } from '../../core/idempotency';
import { InvalidFileError } from '../../lib/files';
import { opContext } from '../billing/billing.service';
import {
  addAttachment,
  createCategory,
  createExpense,
  getExpense,
  listCategories,
  listExpenses,
  readAttachment,
  removeAttachment,
  updateCategory,
  updateExpense,
  voidExpense,
} from './expenses.service';

export const expensesRouter = Router();

expensesRouter.get('/categories', requirePermission('expenses.read'), async (req, res) => {
  const { db, tenantId } = tenantContext(req);
  res.json({ items: await listCategories(db, tenantId) });
});

expensesRouter.post('/categories', requirePermission('expenses.manage'), async (req, res) => {
  const ctx = opContext(req);
  const { name } = expenseCategorySchema.parse(req.body);
  const { db, tenantId } = tenantContext(req);
  await inTransaction(db, (tx) => createCategory(tx, ctx, name));
  res.status(201).json({ items: await listCategories(db, tenantId) });
});

expensesRouter.patch('/categories/:id', requirePermission('expenses.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = expenseCategoryUpdateSchema.parse(req.body);
  const { db, tenantId } = tenantContext(req);
  await inTransaction(db, (tx) => updateCategory(tx, ctx, id, input));
  res.json({ items: await listCategories(db, tenantId) });
});

expensesRouter.get('/', requirePermission('expenses.read'), async (req, res) => {
  const q = expenseListQuerySchema.parse(req.query);
  res.json(await listExpenses(tenantContext(req).db, opContext(req), q));
});

/** Money write: Idempotency-Key supported. */
expensesRouter.post('/', requirePermission('expenses.manage'), async (req, res) => {
  const ctx = opContext(req);
  const input = expenseSchema.parse(req.body);
  await idempotentWrite(req, res, 'expense:create', async (tx) => ({ status: 201, body: await createExpense(tx, ctx, input) }));
});

expensesRouter.get('/:id', requirePermission('expenses.read'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  res.json(await getExpense(tenantContext(req).db, opContext(req), id));
});

expensesRouter.put('/:id', requirePermission('expenses.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const input = expenseSchema.parse(req.body);
  res.json(await inTransaction(tenantContext(req).db, (tx) => updateExpense(tx, ctx, id, input)));
});

expensesRouter.post('/:id/void', requirePermission('expenses.manage'), async (req, res) => {
  const ctx = opContext(req);
  const id = uuidSchema.parse(req.params.id);
  const { reason } = voidSchema.parse(req.body);
  res.json(await inTransaction(tenantContext(req).db, (tx) => voidExpense(tx, ctx, id, reason)));
});

/**
 * Upload: the file is the request body (any Content-Type; the bytes decide the type) and its
 * name is in X-File-Name, URL-encoded.
 */
expensesRouter.post(
  '/:id/attachments',
  requirePermission('expenses.manage'),
  express.raw({ type: () => true, limit: MAX_ATTACHMENT_BYTES }),
  async (req, res) => {
    const ctx = opContext(req);
    const id = uuidSchema.parse(req.params.id);
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Choose a file to upload');
    let name = 'attachment';
    try {
      name = decodeURIComponent(req.get('x-file-name') ?? 'attachment');
    } catch {
      // keep the default
    }
    try {
      res.status(201).json(await addAttachment(tenantContext(req).db, ctx, id, req.body, name));
    } catch (err) {
      if (err instanceof InvalidFileError) throw new AppError(415, 'UNSUPPORTED_FILE', err.message);
      throw err;
    }
  },
);

expensesRouter.get('/:id/attachments/:attachmentId', requirePermission('expenses.read'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  const attachmentId = uuidSchema.parse(req.params.attachmentId);
  const file = await readAttachment(tenantContext(req).db, opContext(req), id, attachmentId);
  // Served as data only: no scripts, no sniffing, never as a page of this origin.
  res.set({
    'Content-Type': file.contentType,
    'Content-Length': String(file.body.length),
    'Content-Disposition': `${file.contentType === 'application/pdf' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  res.end(file.body);
});

expensesRouter.delete('/:id/attachments/:attachmentId', requirePermission('expenses.manage'), async (req, res) => {
  const id = uuidSchema.parse(req.params.id);
  const attachmentId = uuidSchema.parse(req.params.attachmentId);
  res.json(await removeAttachment(tenantContext(req).db, opContext(req), id, attachmentId));
});
