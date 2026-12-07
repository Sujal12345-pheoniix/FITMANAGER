/**
 * Provider webhooks (mounted outside /api/v1: no session, no CSRF). Each request is
 * authenticated by the provider's signature before anything is read.
 *
 * WhatsApp Cloud API: delivery statuses (sent → delivered → read, or failed) and inbound replies.
 * A STOP reply opts the member out of WhatsApp at every gym that messaged that number.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { NotificationStatus } from '@fitmanager/shared';
import { type Prisma } from '@prisma/client';
import express, { Router } from 'express';
import { config } from '../../core/config';
import { logger } from '../../core/logger';
import { prisma } from '../../core/prisma';

export const webhooksRouter = Router();

/** Verify the X-Hub-Signature-256 header: HMAC-SHA256 of the raw body with the app secret. */
export function validWhatsAppSignature(raw: Buffer, header: string | undefined, secret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  let given: Buffer;
  try {
    given = Buffer.from(header.slice(7), 'hex');
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

const STATUS_MAP: Record<string, NotificationStatus> = {
  sent: 'SENT',
  delivered: 'DELIVERED',
  read: 'READ',
  failed: 'FAILED',
};
/** Statuses only move forward; a late "sent" never overwrites "read". */
const RANK: Partial<Record<NotificationStatus, number>> = { SENT: 1, DELIVERED: 2, READ: 3 };

const STOP_WORDS = new Set(['STOP', 'STOP ALL', 'UNSUBSCRIBE', 'OPT OUT', 'OPTOUT', 'CANCEL']);

interface WaStatus {
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
interface WaMessage {
  id: string;
  from: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
}
interface WaPayload {
  object?: string;
  entry?: { changes?: { field?: string; value?: { statuses?: WaStatus[]; messages?: WaMessage[] } }[] }[];
}

/** Records the event; false if this exact event was already processed (providers resend). */
async function firstTime(tx: Prisma.TransactionClient, eventId: string, payload: unknown): Promise<boolean> {
  const res = await tx.webhookEvent.createMany({
    data: [{ provider: 'meta', eventId, payload: payload as Prisma.InputJsonValue, processedAt: new Date() }],
    skipDuplicates: true,
  });
  return res.count === 1;
}

async function applyStatus(s: WaStatus) {
  const next = STATUS_MAP[s.status];
  if (!next || !s.id) return;
  await prisma.$transaction(async (tx) => {
    if (!(await firstTime(tx, `status:${s.id}:${s.status}`, s))) return;
    const n = await tx.notification.findFirst({ where: { provider: 'meta', providerMessageId: s.id } });
    if (!n) return;
    const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
    const current = RANK[n.status] ?? 0;
    let data: Prisma.NotificationUpdateInput | null = null;
    let detail = '';
    if (next === 'FAILED') {
      // A failure report after delivery is ignored; before it, the message did not arrive.
      if (current <= 1) {
        const e = s.errors?.[0];
        detail = [e?.code, e?.title ?? e?.message, e?.error_data?.details].filter(Boolean).join(' · ') || 'Failed';
        data = { status: 'FAILED', failedAt: at, lastError: detail.slice(0, 500) };
      }
    } else if ((RANK[next] ?? 0) > current) {
      detail = next === 'DELIVERED' ? 'Delivered to the phone' : next === 'READ' ? 'Read by the member' : 'Sent by WhatsApp';
      data = {
        status: next,
        ...(next === 'DELIVERED' && { deliveredAt: at }),
        ...(next === 'READ' && { readAt: at, deliveredAt: n.deliveredAt ?? at }),
      };
    }
    if (!data) return;
    await tx.notification.update({ where: { id: n.id }, data });
    await tx.notificationEvent.create({ data: { tenantId: n.tenantId, notificationId: n.id, status: next, detail } });
  });
}

async function applyInbound(m: WaMessage) {
  const text = (m.text?.body ?? m.button?.text ?? '').trim().toUpperCase();
  if (!STOP_WORDS.has(text) || !m.from) return;
  const recipient = `+${m.from.replace(/\D/g, '')}`;
  await prisma.$transaction(async (tx) => {
    if (!(await firstTime(tx, `message:${m.id}`, { id: m.id, type: m.type, stop: true }))) return;
    // Only members we have messaged at this number, at whichever gyms did so.
    const sent = await tx.notification.findMany({
      where: { channel: 'WHATSAPP', recipient, memberId: { not: null } },
      select: { tenantId: true, memberId: true },
      distinct: ['tenantId', 'memberId'],
    });
    for (const { tenantId, memberId } of sent) {
      const updated = await tx.member.updateMany({
        where: { tenantId, id: memberId!, whatsappOptOutAt: null },
        data: { whatsappOptOutAt: new Date() },
      });
      if (updated.count) {
        await tx.auditLog.create({
          data: {
            tenantId,
            actorUserId: null,
            action: 'member.whatsapp_opted_out',
            entityType: 'Member',
            entityId: memberId,
            metadata: { via: 'WhatsApp reply', word: text },
          },
        });
      }
    }
  });
}

const raw = express.raw({ type: '*/*', limit: '1mb' });

/** Meta's subscription check: echo the challenge if the verify token matches. */
webhooksRouter.get('/whatsapp', (req, res) => {
  const token = config.WHATSAPP_VERIFY_TOKEN;
  const given = String(req.query['hub.verify_token'] ?? '');
  const ok =
    req.query['hub.mode'] === 'subscribe' &&
    !!token &&
    given.length === token.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(token));
  if (!ok) {
    res.sendStatus(403);
    return;
  }
  res.type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
});

webhooksRouter.post('/whatsapp', raw, async (req, res) => {
  const secret = config.WHATSAPP_APP_SECRET;
  if (!secret) {
    res.sendStatus(503); // not configured: never accept unsigned events
    return;
  }
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!validWhatsAppSignature(body, req.get('X-Hub-Signature-256'), secret)) {
    logger.warn('whatsapp webhook: bad signature');
    res.sendStatus(401);
    return;
  }
  let payload: WaPayload;
  try {
    payload = JSON.parse(body.toString('utf8')) as WaPayload;
  } catch {
    res.sendStatus(400);
    return;
  }
  try {
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const s of change.value?.statuses ?? []) await applyStatus(s);
        for (const m of change.value?.messages ?? []) await applyInbound(m);
      }
    }
  } catch (err) {
    // 500 makes Meta retry; events already applied are skipped by their dedupe key.
    logger.error({ err }, 'whatsapp webhook processing failed');
    res.sendStatus(500);
    return;
  }
  res.sendStatus(200);
});
