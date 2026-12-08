/**
 * Sends one notification. Safe to call more than once for the same row: a worker first claims
 * the row (status PENDING/QUEUED and no live claim), so two workers can never both send it.
 */
import type { NotificationChannel, NotificationStatus } from '@fitmanager/shared';
import { prisma } from '../../core/prisma';
import { tenantDb } from '../../core/tenant-db';
import { consentProblem, messageMemberSelect } from './outbox';
import { CHANNEL_LABEL, PermanentSendError, providerFor } from './providers';

/** How long a claim lasts. Longer than one provider call (15 s timeout) with room to spare. */
const CLAIM_MS = 2 * 60 * 1000;

export type DeliveryOutcome =
  | { outcome: 'sent'; status: Extract<NotificationStatus, 'SENT' | 'SIMULATED'> }
  | { outcome: 'skipped'; reason: string }
  | { outcome: 'failed'; reason: string }
  | { outcome: 'retry'; reason: string }
  | { outcome: 'not-claimed' };

/**
 * @param finalAttempt when true, a temporary failure is recorded as FAILED instead of RETRY.
 */
export async function deliverNotification(notificationId: string, opts: { finalAttempt?: boolean } = {}): Promise<DeliveryOutcome> {
  const head = await prisma.notification.findUnique({ where: { id: notificationId }, select: { tenantId: true } });
  if (!head) return { outcome: 'not-claimed' };
  const db = tenantDb(head.tenantId);

  const now = new Date();
  const claimed = await db.notification.updateMany({
    where: {
      id: notificationId,
      status: { in: ['PENDING', 'QUEUED'] },
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
    },
    data: { lockedUntil: new Date(now.getTime() + CLAIM_MS), attempts: { increment: 1 }, status: 'QUEUED', queuedAt: now },
  });
  if (claimed.count !== 1) return { outcome: 'not-claimed' };

  const n = await db.notification.findUniqueOrThrow({
    where: { id: notificationId },
    include: { member: { select: messageMemberSelect } },
  });

  const finish = async (status: NotificationStatus, detail: string, data: Record<string, unknown> = {}) => {
    await db.$transaction([
      db.notification.update({ where: { id: n.id }, data: { status, lockedUntil: null, ...data } }),
      db.notificationEvent.create({ data: { tenantId: n.tenantId, notificationId: n.id, status, detail } }),
    ]);
  };

  // Consent may have changed since the message was created (a STOP reply, staff edit).
  const consent = n.member ? consentProblem(n.member, n.channel, n.category) : null;
  if (consent) {
    await finish('SKIPPED', consent, { skipReason: consent });
    return { outcome: 'skipped', reason: consent };
  }

  const provider = providerFor(n.channel as NotificationChannel);
  if (!provider) {
    const reason = `${CHANNEL_LABEL[n.channel as NotificationChannel]} is not set up for this gym yet`;
    await finish('SKIPPED', reason, { skipReason: reason });
    return { outcome: 'skipped', reason };
  }

  // Email goes out under the gym's name, with replies to the gym.
  const gym =
    n.channel === 'EMAIL' ? await db.tenant.findUnique({ where: { id: n.tenantId }, select: { name: true, contactEmail: true } }) : null;

  try {
    const result = await provider.send({
      channel: n.channel as NotificationChannel,
      to: n.recipient,
      subject: n.subject,
      body: n.body,
      params: (n.params as { name: string; value: string }[] | null) ?? [],
      providerTemplate: n.providerTemplate,
      language: n.language,
      senderName: gym?.name,
      replyTo: gym?.contactEmail,
      tenantId: n.tenantId,
      notificationId: n.id,
    });
    const status = result.simulated ? 'SIMULATED' : 'SENT';
    await finish(
      status,
      result.simulated ? 'Development simulator: nothing was delivered' : (result.detail ?? `Accepted by ${result.provider}`),
      { provider: result.provider, providerMessageId: result.providerMessageId, sentAt: new Date(), lastError: null },
    );
    return { outcome: 'sent', status };
  } catch (err) {
    const reason = (err as Error).message.slice(0, 500);
    if (err instanceof PermanentSendError || opts.finalAttempt) {
      await finish('FAILED', reason, { provider: provider.name, lastError: reason, failedAt: new Date() });
      return { outcome: 'failed', reason };
    }
    // Temporary: release the claim so the next attempt can pick it up.
    await db.$transaction([
      db.notification.update({ where: { id: n.id }, data: { lockedUntil: null, lastError: reason, provider: provider.name } }),
      db.notificationEvent.create({
        data: { tenantId: n.tenantId, notificationId: n.id, status: 'QUEUED', detail: `Attempt ${n.attempts} failed, will retry: ${reason}` },
      }),
    ]);
    return { outcome: 'retry', reason };
  }
}

/**
 * Notifications that should be in the queue but may not be: created while Redis was down, or
 * whose job was lost. Rows already claimed by a live worker are left alone.
 */
export async function findStrandedNotifications(olderThanMs: number, limit = 500): Promise<string[]> {
  const cutoff = new Date(Date.now() - olderThanMs);
  const rows = await prisma.notification.findMany({
    where: {
      status: { in: ['PENDING', 'QUEUED'] },
      scheduledFor: { lte: new Date() },
      updatedAt: { lt: cutoff },
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }],
    },
    select: { id: true },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  return rows.map((r) => r.id);
}
