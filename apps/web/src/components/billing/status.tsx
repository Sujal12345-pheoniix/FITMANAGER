import type { MemberStatus, SubscriptionStatus } from '@fitmanager/shared';
import { Badge } from '@/components/ui/primitives';
import { countdown, MEMBER_STATUS, PAYMENT_STATUS, SUBSCRIPTION_STATUS } from '@/lib/format';
import { cn } from '@/lib/utils';

export function MemberStatusBadge({ status }: { status: MemberStatus }) {
  const s = MEMBER_STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function SubscriptionStatusBadge({ status }: { status: SubscriptionStatus }) {
  const s = SUBSCRIPTION_STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function PaymentStatusBadge({ status }: { status: string }) {
  const s = PAYMENT_STATUS[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** "12 days left" / "Expires today" / "Expired 3 days ago", coloured by urgency. */
export function Countdown({ days, className }: { days: number; className?: string }) {
  const c = countdown(days);
  return <span className={cn('whitespace-nowrap tabular-nums', c.className, className)}>{c.label}</span>;
}
