import type { ReceiptDto } from '@fitmanager/shared';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { PaymentStatusBadge } from '@/components/billing/status';
import { formatDate, money, PAYMENT_METHOD_LABEL } from '@/lib/format';

function Line({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-6 py-1.5">
      <dt className="text-ink-muted">{label}</dt>
      <dd className={strong ? 'font-semibold text-ink tabular-nums' : 'text-right text-ink tabular-nums'}>{value}</dd>
    </div>
  );
}

/** A printable receipt. Members get the same receipt without staff-only lines. */
export function ReceiptView({ receipt, forMember = false }: { receipt: ReceiptDto; forMember?: boolean }) {
  const { payment, gym, branch, member, subscription } = receipt;
  const c = gym.currency;
  const paidAt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: gym.timezone }).format(
    new Date(payment.paidAt),
  );

  return (
    <article className="rounded-[var(--radius-card)] border border-line bg-surface p-6 shadow-[var(--shadow-card)] sm:p-8 print:border-0 print:p-0 print:shadow-none">
      <header className="flex items-start justify-between gap-4 border-b border-line pb-5">
        <div className="min-w-0">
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
        {forMember ? (
          <p>This receipt was generated from {gym.name}’s records in FitManager.</p>
        ) : (
          <>
            <p>Recorded by {payment.recordedByName ?? '—'}. This receipt was generated from FitManager records.</p>
            <p className="mt-1 print:hidden">
              <Link href={`/members/${payment.memberId}`} className="text-brand-700 hover:underline">
                Open member profile
              </Link>
            </p>
          </>
        )}
      </footer>
    </article>
  );
}
