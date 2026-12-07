'use client';

import type { SubscriptionDto } from '@fitmanager/shared';
import { Ban, CalendarPlus, History, IndianRupee, Pause, Play } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Dialog } from '@/components/ui/dialog';
import { ActionMenu } from '@/components/ui/menu';
import { ErrorState, LoadingRows } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { useSubscription } from '@/lib/billing-queries';
import { formatDate, formatDateTimeShort, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { useApp } from '@/lib/session';
import { AdjustDialog, PaymentDialog, type AdjustKind } from './dialogs';
import { SubscriptionStatusBadge } from './status';

const ADJUST_LABEL = { FREEZE: 'Frozen', UNFREEZE: 'Freeze ended', EXTENSION: 'Extended', CANCELLATION: 'Cancelled' } as const;

function HistoryDialog({ id, open, onOpenChange }: { id: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { session } = useApp();
  const q = useSubscription(open ? id : null);
  const currency = session.tenant?.currency ?? 'INR';
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Membership history" size="lg">
      {q.isPending ? (
        <LoadingRows rows={3} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <div className="space-y-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-medium text-ink">{q.data.subscription.planName}</p>
              <p className="text-ink-muted">
                {formatDate(q.data.subscription.startDate)} – {formatDate(q.data.subscription.effectiveEndDate)}
                {q.data.subscription.effectiveEndDate !== q.data.subscription.endDate &&
                  ` (originally ${formatDate(q.data.subscription.endDate)})`}
              </p>
            </div>
            <SubscriptionStatusBadge status={q.data.subscription.status} />
          </div>
          <section>
            <h3 className="mb-2 font-medium text-ink">Changes</h3>
            {q.data.adjustments.length === 0 ? (
              <p className="text-ink-muted">No freezes, extensions or cancellations.</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {q.data.adjustments.map((a) => (
                  <li key={a.id} className="px-3 py-2">
                    <p className="text-ink">
                      {ADJUST_LABEL[a.type]}
                      {a.days !== null && ` · ${a.days} day(s)`}
                      {a.fromDate && a.toDate && ` · ${formatDate(a.fromDate)} – ${formatDate(a.toDate)}`}
                    </p>
                    <p className="text-xs text-ink-muted">
                      {a.reason} · {a.actorName ?? 'System'} · {formatDateTimeShort(a.createdAt)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {q.data.payments.length > 0 && (
            <section>
              <h3 className="mb-2 font-medium text-ink">Payments</h3>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {q.data.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span>
                      <Link href={`/payments/${p.id}/receipt`} className="font-medium text-brand-700 hover:underline">
                        {p.receiptNo}
                      </Link>
                      <span className="text-ink-muted">
                        {' '}
                        · {PAYMENT_METHOD_LABEL[p.method] ?? p.method} · {formatDateTimeShort(p.paidAt)}
                      </span>
                    </span>
                    <span className="tabular-nums">{money(p.amount, currency)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** The actions menu for one membership row, with the dialogs it opens. */
export function SubscriptionActions({ sub }: { sub: SubscriptionDto }) {
  const { can, session } = useApp();
  const today = session.tenant!.today;
  const [adjust, setAdjust] = useState<AdjustKind | null>(null);
  const [paying, setPaying] = useState(false);
  const [history, setHistory] = useState(false);

  const live = sub.state === 'ACTIVE';
  const notEnded = sub.effectiveEndDate >= today;
  const freezeOpen = !!sub.frozenUntil && sub.frozenUntil >= today;
  const canFreeze =
    live && notEnded && !freezeOpen && sub.maxFreezeCount > sub.freezeCount && sub.maxFreezeDays > sub.freezeDays;

  return (
    <>
      <ActionMenu
        label={`Actions for ${sub.planName}`}
        actions={[
          {
            label: 'Record payment',
            icon: <IndianRupee />,
            onSelect: () => setPaying(true),
            hidden: !can('payments.record') || sub.amountDue === '0.00',
          },
          { label: 'Freeze', icon: <Pause />, onSelect: () => setAdjust('freeze'), hidden: !can('subscriptions.adjust') || !canFreeze },
          { label: 'End freeze', icon: <Play />, onSelect: () => setAdjust('unfreeze'), hidden: !can('subscriptions.adjust') || !live || !freezeOpen },
          { label: 'Extend', icon: <CalendarPlus />, onSelect: () => setAdjust('extend'), hidden: !can('subscriptions.adjust') || !live },
          { label: 'History', icon: <History />, onSelect: () => setHistory(true) },
          { label: 'Cancel membership', icon: <Ban />, danger: true, onSelect: () => setAdjust('cancel'), hidden: !can('subscriptions.cancel') || !live },
        ]}
      />
      <AdjustDialog kind={adjust} onClose={() => setAdjust(null)} subscription={sub} />
      <PaymentDialog open={paying} onOpenChange={setPaying} subscription={sub} />
      <HistoryDialog id={sub.id} open={history} onOpenChange={setHistory} />
    </>
  );
}
