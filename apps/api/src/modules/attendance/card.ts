/**
 * Printed check-in cards (ADR-11, as built in Phase 4). The QR holds
 * `FMC1.<memberId>.<version>.<signature>`; the signature binds the gym, the member and the card
 * version. Reissuing a card bumps the version, so a lost or shared card stops working.
 * The Phase 5 member app adds a rotating code for the same scanner.
 */
import { createHash, createHmac } from 'node:crypto';
import { CARD_TOKEN_PREFIX, parseCardToken } from '@fitmanager/shared';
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

export type CardCheck = { ok: true; memberId: string; version: number } | { ok: false; reason: 'UNREADABLE' | 'INVALID' };

/** Checks the signature for this gym. Whether the version is still current is up to the caller. */
export function verifyCardToken(tenantId: string, text: string): CardCheck {
  const t = parseCardToken(text);
  if (!t) return { ok: false, reason: 'UNREADABLE' };
  if (!safeEqual(t.signature, signature(tenantId, t.memberId, t.version))) return { ok: false, reason: 'INVALID' };
  return { ok: true, memberId: t.memberId, version: t.version };
}

export function qrSvg(token: string): Promise<string> {
  return QRCode.toString(token, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
}
