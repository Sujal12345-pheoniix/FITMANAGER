'use client';

import type { RenewalRequestDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, Check, Clock } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Field, FormError, Textarea } from '@/components/ui/form';
import { Card, EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { api, errorMessage, newIdempotencyKey } from '@/lib/api';
import { durationText, formatDateTimeShort, money } from '@/lib/format';
import { invalidateMe, useMemberHome, useMyPlans } from '@/lib/portal-queries';
import { cn } from '@/lib/utils';

function OpenRequest({ request }: { request: RenewalRequestDto }) {
  const qc = useQueryClient();
  async function cancel() {
    try {
      await api.post(`/me/renewal-requests/${request.id}/cancel`, {});
      toast.success('Request cancelled');
      await invalidateMe(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <Clock className="mt-0.5 size-5 shrink-0 text-info-700" aria-hidden />
        <div className="min-w-0 text-sm">
          <p className="font-medium text-ink">You asked to renew with {request.plan.name}</p>
          <p className="text-ink-muted">Sent {formatDateTimeShort(request.createdAt)}.</p>
          <p className="mt-2 text-ink-muted">
            The front desk will confirm the dates and take payment when you visit. You’ll get a notification here once it’s done.
          </p>
          {request.note && <p className="mt-2 text-ink">“{request.note}”</p>}
        </div>
      </div>
      <div className="mt-4 flex justify-end">
        <ConfirmDialog
          title="Cancel this request?"
          description="The desk will no longer see it. You can send a new one any time."
          confirmLabel="Cancel request"
          onConfirm={cancel}
          trigger={(openDialog) => (
            <Button variant="secondary" onClick={openDialog}>
              Cancel request
            </Button>
          )}
        />
      </div>
    </Card>
  );
}

export default function RenewPage() {
  const qc = useQueryClient();
  const home = useMemberHome();
  const plans = useMyPlans();
  const [planId, setPlanId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  const currency = home.data?.gym.currency ?? 'INR';
  const open = home.data?.openRenewalRequest ?? null;

  async function submit() {
    if (!planId) {
      setError('Choose a plan');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.post('/me/renewal-requests', { planId, note }, { idempotencyKey: key });
      toast.success('Request sent to the front desk');
      // A later request (after cancelling this one) is a new action.
      setKey(newIdempotencyKey());
      await invalidateMe(qc);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Link href="/me/membership" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden /> Membership
      </Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Renew membership</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Pick a plan and the front desk will set it up. Nothing is charged in the app: you pay at the desk.
        </p>
      </div>

      {home.isPending ? (
        <Card>
          <LoadingRows rows={3} />
        </Card>
      ) : home.isError ? (
        <Card>
          <ErrorState message={errorMessage(home.error)} onRetry={() => void home.refetch()} />
        </Card>
      ) : open ? (
        <OpenRequest request={open} />
      ) : home.data.member.suspended ? (
        <Card className="p-5 text-sm text-danger-700">Your membership is on hold. Please speak to the front desk.</Card>
      ) : (
        <Card>
          {plans.isPending ? (
            <LoadingRows rows={3} />
          ) : plans.isError ? (
            <ErrorState message={errorMessage(plans.error)} onRetry={() => void plans.refetch()} />
          ) : plans.data.length === 0 ? (
            <EmptyState icon={CalendarClock} title="No plans available" description="Please ask the front desk about renewing." />
          ) : (
            <form
              noValidate
              className="space-y-4 p-5"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <FormError message={error} />
              <fieldset>
                <legend className="mb-2 text-sm font-medium text-ink">Plan</legend>
                <div className="space-y-2">
                  {plans.data.map((p) => {
                    const selected = p.id === planId;
                    return (
                      <label
                        key={p.id}
                        className={cn(
                          'flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors',
                          selected ? 'border-brand-600 bg-brand-50' : 'border-line hover:border-line-strong',
                        )}
                      >
                        <input
                          type="radio"
                          name="plan"
                          value={p.id}
                          checked={selected}
                          onChange={() => setPlanId(p.id)}
                          className="sr-only"
                        />
                        <span
                          className={cn(
                            'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border',
                            selected ? 'border-brand-600 bg-brand-600 text-white' : 'border-line-strong',
                          )}
                          aria-hidden
                        >
                          {selected && <Check className="size-3.5" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="font-medium text-ink">{p.name}</span>
                            <span className="font-semibold text-ink tabular-nums">{money(p.total, currency)}</span>
                          </span>
                          <span className="block text-sm text-ink-muted">
                            {durationText(p.durationValue, p.durationUnit)}
                            {p.registrationFee !== '0.00' && ` · includes ${money(p.registrationFee, currency)} registration`}
                            {p.taxRatePercent !== '0' && p.taxRatePercent !== '0.00' && ` · incl. ${Number(p.taxRatePercent)}% tax`}
                          </span>
                          {p.description && <span className="mt-1 block text-sm text-ink-muted">{p.description}</span>}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <Field label="Note for the desk (optional)" hint="For example, when you’d like it to start.">
                {(f) => <Textarea {...f} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="min-h-20" />}
              </Field>
              <p className="text-xs text-ink-muted">
                Prices are what the desk would charge today. The desk confirms the final amount and any discount.
              </p>
              <Button type="submit" size="lg" className="w-full" loading={busy}>
                Send request
              </Button>
            </form>
          )}
        </Card>
      )}
    </div>
  );
}
