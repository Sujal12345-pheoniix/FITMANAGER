/**
 * Web push to the member app (Phase 5). A push is a convenience on top of the app's inbox: the
 * message is already stored, so a failed push never loses it. Subscriptions the push service
 * reports as gone (404/410) are deleted.
 */
import webpush from 'web-push';
import { config, isTest } from '../core/config';
import { logger } from '../core/logger';
import { prisma } from '../core/prisma';

export const pushConfigured = !!(config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY);
if (pushConfigured) webpush.setVapidDetails(config.VAPID_SUBJECT, config.VAPID_PUBLIC_KEY!, config.VAPID_PRIVATE_KEY!);

export interface PushPayload {
  title: string;
  body: string;
  /** Page the notification opens. */
  url: string;
  /** Same tag = the newer notification replaces the older one on the device. */
  tag: string;
}

export interface PushOutcome {
  devices: number;
  sent: number;
  removed: number;
  failed: number;
}

type Sender = (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<void>;

const realSender: Sender = async (sub, payload) => {
  await webpush.sendNotification(sub, payload, { TTL: 24 * 60 * 60, timeout: 10_000, urgency: 'normal' });
};

let sender: Sender | null = pushConfigured && !isTest ? realSender : null;

/** Tests only: capture pushes instead of calling push services. */
export function setPushSenderForTest(fn: Sender | null) {
  if (!isTest) throw new Error('setPushSenderForTest is for tests only');
  sender = fn;
}

export function pushAvailable(): boolean {
  return sender !== null;
}

export async function pushToUser(tenantId: string, userId: string, payload: PushPayload): Promise<PushOutcome> {
  const outcome: PushOutcome = { devices: 0, sent: 0, removed: 0, failed: 0 };
  if (!sender) return outcome;
  const subs = await prisma.pushSubscription.findMany({ where: { tenantId, userId } });
  outcome.devices = subs.length;
  const body = JSON.stringify(payload);
  for (const s of subs) {
    try {
      await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body);
      outcome.sent++;
      await prisma.pushSubscription.update({ where: { id: s.id }, data: { lastSuccessAt: new Date() } });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        // The browser unsubscribed or the subscription expired: forget it.
        await prisma.pushSubscription.deleteMany({ where: { id: s.id } });
        outcome.removed++;
      } else {
        outcome.failed++;
        logger.warn({ status, subscriptionId: s.id }, 'web push failed');
      }
    }
  }
  return outcome;
}
