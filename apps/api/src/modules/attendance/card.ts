/**
 * Printed check-in cards (ADR-11, as built in Phase 4). The QR holds
 * `FMC1.<memberId>.<version>.<signature>`; the signature binds the gym, the member and the card
 * version. Reissuing a card bumps the version, so a lost or shared card stops working.
 * The Phase 5 member app adds a rotating code for the same scanner.
 */
import { createHash, createHmac } from 'node:crypto';
import { APP_CODE_PREFIX, appCodeWindow, CARD_TOKEN_PREFIX, parseCardToken } from '@fitmanager/shared';
import QRCode from 'qrcode';
import { config } from '../../core/config';
import { safeEqual } from '../../core/security';

const key = config.CARD_SECRET ?? createHash('sha256').update(`card-secret:${config.SESSION_SECRET}`).digest('base64url');

function signature(tenantId: string, memberId: string, version: number): string {
  // 132 bits of the HMAC: far beyond guessing, short enough for a small QR.
  return createHmac('sha256', key).update(`card|${tenantId}|${memberId}|${version}`).digest('base64url').slice(0, 22);
}

export function cardToken(tenantId: string, memberId: string, version: number): string {
  return `${CARD_TOKEN_PREFIX}.${memberId}.${version}.${signature(tenantId, memberId, version)}`;
}

function appSignature(tenantId: string, memberId: string, version: number, window: number): string {
  return createHmac('sha256', key).update(`app|${tenantId}|${memberId}|${version}|${window}`).digest('base64url').slice(0, 22);
}

/** The member app's rotating code for a time window (Phase 5). */
export function appCode(tenantId: string, memberId: string, version: number, window = appCodeWindow()): string {
  return `${APP_CODE_PREFIX}.${memberId}.${version}.${window}.${appSignature(tenantId, memberId, version, window)}`;
}

/** An app code works for its own window and the two before it: 60–90 seconds after it was shown. */
export const APP_CODE_GRACE_WINDOWS = 2;

export type CardCheck =
  | { ok: true; kind: 'card' | 'app'; memberId: string; version: number }
  | { ok: false; reason: 'UNREADABLE' | 'INVALID' | 'EXPIRED' };

/** Checks the signature for this gym (and an app code's age). Whether the version is still current is up to the caller. */
export function verifyCardToken(tenantId: string, text: string, now = new Date()): CardCheck {
  const t = parseCardToken(text);
  if (!t) return { ok: false, reason: 'UNREADABLE' };
  if (t.kind === 'card') {
    if (!safeEqual(t.signature, signature(tenantId, t.memberId, t.version))) return { ok: false, reason: 'INVALID' };
    return { ok: true, kind: 'card', memberId: t.memberId, version: t.version };
  }
  const w = t.window!;
  if (!safeEqual(t.signature, appSignature(tenantId, t.memberId, t.version, w))) return { ok: false, reason: 'INVALID' };
  const current = appCodeWindow(now);
  if (w > current || w < current - APP_CODE_GRACE_WINDOWS) return { ok: false, reason: 'EXPIRED' };
  return { ok: true, kind: 'app', memberId: t.memberId, version: t.version };
}

export function qrSvg(token: string): Promise<string> {
  return QRCode.toString(token, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
}
