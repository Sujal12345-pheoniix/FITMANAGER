'use client';

import type { RenewalRequestStatus } from '@fitmanager/shared';
import { ChevronRight, CreditCard, ReceiptText, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { PaymentStatusBadge, SubscriptionStatusBadge } from '@/components/billing/status';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader, EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { formatDate, formatDateTimeShort, money, PAYMENT_METHOD_LABEL, type Tone } from '@/lib/format';
import { useMemberHome, useMyMemberships, useMyPayments, useMyRenewals } from '@/lib/portal-queries';

const REQUEST_STATUS: Record<RenewalRequestStatus, { label: string; tone: Tone }> = {
  OPEN: { label: 'Waiting', tone: 'info' },
  COMPLETED: { label: 'Renewed', tone: 'success' },
  DECLINED: { label: 'Declined', tone: 'danger' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

function Memberships({ currency }: { currency: string }) {
  const q = useMyMemberships();
  return (
    <Card>
      <CardHeader
        title="Memberships"
        actions={
          <Button asChild size="sm" variant="secondary">
            <Link href="/me/renew">
              <RotateCcw /> Renew
            </Link>
          </Button>
        }
      />
      {q.isPending ? (
        <LoadingRows rows={2} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState icon={CreditCard} title="No memberships yet" description="Your memberships will show here once the desk sells one." />
      ) : (
        <ul className="divide-y divide-line">
          {q.data.map((s) => (
            <li key={s.id} className="px-5 py-4 text-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{s.planName}</p>
                  <p className="text-ink-muted">
                    {formatDate(s.startDate)} – {formatDate(s.effectiveEndDate)} · {s.branchName}
                  </p>
                </div>
                <SubscriptionStatusBadge status={s.status} />
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-ink-muted">
                <span>Total {money(s.finalAmount, currency)}</span>
                <span>Paid {money(s.amountPaid, currency)}</span>
                {s.amountDue !== '0.00' && <span className="font-medium text-warn-700">Due {money(s.amountDue, currency)}</span>}
                <PaymentStatusBadge status={s.paymentStatus} />
              </div>
              {s.frozenFrom && s.frozenUntil && (
                <p className="mt-1 text-info-700">
                  Frozen {formatDate(s.frozenFrom)} – {formatDate(s.frozenUntil)}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Payments({ currency }: { currency: string }) {
  const q = useMyPayments();
  return (
    <Card>
      <CardHeader title="Payments" description="Tap a payment for its receipt" />
      {q.isPending ? (
        <LoadingRows rows={2} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState icon={ReceiptText} title="No payments yet" />
      ) : (
        <ul className="divide-y divide-line">
          {q.data.map((p) => (
            <li key={p.id}>
              <Link href={`/me/payments/${p.id}`} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-subtle">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink tabular-nums">
                    {money(p.amount, currency)}
                    {p.refunded !== '0.00' && <span className="font-normal text-ink-muted"> · {money(p.refunded, currency)} refunded</span>}
                  </p>
                  <p className="truncate text-ink-muted">
                    {p.planName} · {PAYMENT_METHOD_LABEL[p.method] ?? p.method} · {formatDateTimeShort(p.paidAt)}
                  </p>
                </div>
                <span className="hidden text-xs text-ink-muted tabular-nums sm:block">{p.receiptNo}</span>
                <ChevronRight className="size-4 text-ink-faint" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Requests() {
  const q = useMyRenewals();
  if (!q.data?.length) return null;
  return (
    <Card>
      <CardHeader title="Renewal requests" />
      <ul className="divide-y divide-line">
        {q.data.map((r) => (
          <li key={r.id} className="px-5 py-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <p className="font-medium text-ink">{r.plan.name}</p>
              <Badge tone={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</Badge>
            </div>
            <p className="text-ink-muted">Sent {formatDateTimeShort(r.createdAt)}</p>
            {r.status === 'DECLINED' && r.responseNote && <p className="mt-1 text-danger-700">{r.responseNote}</p>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function MyMembershipPage() {
  const home = useMemberHome();
  const currency = home.data?.gym.currency ?? 'INR';
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Membership</h1>
      <Memberships currency={currency} />
      <Requests />
      <Payments currency={currency} />
    </div>
  );
}
