import {
  type CalendarDate,
  countdownLabel,
  expiryUrgency,
  formatMoney,
  type MemberStatus,
  type SubscriptionStatus,
} from '@fitmanager/shared';

export function money(amount: string | null | undefined, currency = 'INR'): string {
  return amount === null || amount === undefined ? '—' : formatMoney(amount, currency);
}

/** '2026-12-07' → '7 Dec 2026'. Calendar dates have no timezone, so format them as UTC. */
export function formatDate(date: CalendarDate | string | null | undefined): string {
  if (!date) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${date.slice(0, 10)}T00:00:00Z`),
  );
}

/** 'YYYY-MM' → 'Dec 26'. */
export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export const MEMBER_STATUS: Record<MemberStatus, { label: string; tone: Tone }> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  EXPIRING_SOON: { label: 'Expiring soon', tone: 'warning' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
  PENDING_PAYMENT: { label: 'Pending payment', tone: 'warning' },
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  FROZEN: { label: 'Frozen', tone: 'info' },
  SUSPENDED: { label: 'Suspended', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  NO_MEMBERSHIP: { label: 'No membership', tone: 'neutral' },
};

export const SUBSCRIPTION_STATUS: Record<SubscriptionStatus, { label: string; tone: Tone }> = {
  ACTIVE: { label: 'Active', tone: 'success' },
  EXPIRING_SOON: { label: 'Expiring soon', tone: 'warning' },
  EXPIRES_TODAY: { label: 'Expires today', tone: 'warning' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
  UPCOMING: { label: 'Upcoming', tone: 'info' },
  FROZEN: { label: 'Frozen', tone: 'info' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

export const PAYMENT_METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CARD: 'Card',
  GATEWAY: 'Online',
  OTHER: 'Other',
};

export const PAYMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  COMPLETED: { label: 'Paid', tone: 'success' },
  PARTIALLY_REFUNDED: { label: 'Part refunded', tone: 'warning' },
  REFUNDED: { label: 'Refunded', tone: 'neutral' },
  REVERSED: { label: 'Reversed', tone: 'danger' },
};

export const DURATION_LABEL = { DAY: 'day', WEEK: 'week', MONTH: 'month', YEAR: 'year' } as const;

export function durationText(value: number, unit: keyof typeof DURATION_LABEL): string {
  return `${value} ${DURATION_LABEL[unit]}${value === 1 ? '' : 's'}`;
}

/** Countdown text and colour for an expiry, e.g. "3 days left" in red. */
export function countdown(days: number): { label: string; className: string } {
  const urgency = expiryUrgency(days);
  const className = {
    healthy: 'text-ink-muted',
    notice: 'text-ink',
    warning: 'text-warn-700',
    critical: 'text-danger-700 font-medium',
    today: 'text-danger-700 font-semibold',
    expired: 'text-danger-700',
  }[urgency];
  return { label: countdownLabel(days), className };
}

/** '7 Dec 2026, 3:45 pm' in the browser's timezone. */
export function formatDateTimeShort(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  );
}

/** '3:45 pm' in the browser's timezone. */
export function formatTime(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

/** plural(1, 'visit') → '1 visit', plural(3, 'visit') → '3 visits'. */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** 85 → '1 h 25 min', 45 → '45 min'. */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Minutes from an ISO time until now. */
export function minutesSince(iso: string, now = Date.now()): number {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}
