'use client';

import { ArrowLeft, Printer } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { use } from 'react';
import { PaymentStatusBadge } from '@/components/billing/status';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { useReceipt } from '@/lib/billing-queries';
import { formatDate, money, PAYMENT_METHOD_LABEL } from '@/lib/format';

function Line({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-6 py-1.5">
      <dt className="text-ink-muted">{label}</dt>
      <dd className={strong ? 'font-semibold text-ink tabular-nums' : 'text-right text-ink tabular-nums'}>{value}</dd>
    </div>
  );
}

export default function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const receipt = useReceipt(id);

  if (receipt.isPending) return <Skeleton className="mx-auto h-[32rem] max-w-xl" />;
  if (receipt.isError) {
    return (
      <Card>
        <ErrorState message={errorMessage(receipt.error)} onRetry={() => void receipt.refetch()} />
      </Card>
    );
  }
  const { payment, gym, branch, member, subscription } = receipt.data;
  const c = gym.currency;
  const paidAt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: gym.timezone }).format(
    new Date(payment.paidAt),
  );

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-4 flex items-center justify-between print:hidden">
        <button onClick={() => router.back()} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Back
        </button>
        <Button onClick={() => window.print()}>
          <Printer /> Print / Save as PDF
        </Button>
      </div>

      <article className="rounded-[var(--radius-card)] border border-line bg-surface p-8 shadow-[var(--shadow-card)] print:border-0 print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-4 border-b border-line pb-5">
          <div>
            <h1 className="text-lg font-semibold text-ink">{gym.name}</h1>
            <p className="text-sm text-ink-muted">{branch.name}</p>
            {branch.address && <p className="text-sm text-ink-muted">{branch.address}</p>}
            <p className="text-sm text-ink-muted">{[branch.phone ?? gym.phone, gym.email].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="text-right">
            <p className="text-xs font-semibold tracking-wider text-ink-muted uppercase">Receipt</p>
            <p className="font-semibold text-ink tabular-nums">{payment.receiptNo}</p>
            <p className="text-sm text-ink-muted">{paidAt}</p>
          </div>
        </header>

        <section className="grid grid-cols-2 gap-4 border-b border-line py-5 text-sm">
          <div>
            <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">Received from</p>
            <p className="mt-1 font-medium text-ink">{member.fullName}</p>
            <p className="text-ink-muted tabular-nums">
              {member.memberCode} · {member.phone}
            </p>
          </div>
          <div>
            <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">For</p>
            <p className="mt-1 font-medium text-ink">{subscription.planName}</p>
            <p className="text-ink-muted">
              {formatDate(subscription.startDate)} – {formatDate(subscription.effectiveEndDate)}
            </p>
          </div>
        </section>

        <div className="flex items-end justify-between border-b border-line py-5">
          <div>
            <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">Amount received</p>
            <p className="mt-1 text-3xl font-semibold tracking-tight text-ink tabular-nums">{money(payment.amount, c)}</p>
          </div>
          <PaymentStatusBadge status={payment.status} />
        </div>

        <dl className="border-b border-line py-4 text-sm">
          <Line label="Payment method" value={PAYMENT_METHOD_LABEL[payment.method] ?? payment.method} />
          {payment.reference && <Line label="Reference" value={payment.reference} />}
          <Line label="Membership total" value={money(subscription.finalAmount, c)} />
          <Line label="Paid so far" value={money(subscription.amountPaid, c)} />
          <Line label="Balance due now" value={money(subscription.amountDue, c)} strong />
        </dl>

        {payment.refunds.length > 0 && (
          <section className="border-b border-line py-4 text-sm">
            <p className="mb-1 font-medium text-ink">Refunds and reversals</p>
            {payment.refunds.map((r) => (
              <Line
                key={r.id}
                label={`${r.kind === 'REVERSAL' ? 'Reversed' : 'Refunded'} ${formatDate(r.createdAt.slice(0, 10))} · ${r.reason}`}
                value={`− ${money(r.amount, c)}`}
              />
            ))}
          </section>
        )}

        <footer className="pt-4 text-xs text-ink-muted">
          <p>Recorded by {payment.recordedByName ?? '—'}. This receipt was generated from FitManager records.</p>
          <p className="mt-1 print:hidden">
            <Link href={`/members/${payment.memberId}`} className="text-brand-700 hover:underline">
              Open member profile
            </Link>
          </p>
        </footer>
      </article>
    </div>
  );
}
