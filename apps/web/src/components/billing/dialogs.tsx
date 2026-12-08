'use client';

import {
  type CalendarDate,
  MANUAL_PAYMENT_METHODS,
  type PaymentDto,
  type SaleResultDto,
  type SubscriptionDto,
} from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select } from '@/components/ui/form';
import { NO_ERRORS, toActionErrors, type ActionErrors } from '@/lib/action-errors';
import { api, newIdempotencyKey } from '@/lib/api';
import { invalidateBilling, usePlans } from '@/lib/billing-queries';
import { formatDate, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { useApp } from '@/lib/session';
import { emptySale, SaleSection, saleBody, salePreview, type SaleDraft } from './sale-section';

type Method = (typeof MANUAL_PAYMENT_METHODS)[number];

/** A new idempotency key each time the dialog opens; retries inside one opening reuse it. */
function useActionKey(open: boolean) {
  const [key, setKey] = useState('');
  useEffect(() => {
    if (open) setKey(newIdempotencyKey());
  }, [open]);
  const rotate = () => {
    const next = newIdempotencyKey();
    setKey(next);
    return next;
  };
  return [key, rotate] as const;
}

function ActionDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  tone = 'primary',
  busy,
  errors,
  onSubmit,
  children,
  size = 'md',
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  submitLabel: string;
  tone?: 'primary' | 'danger';
  busy: boolean;
  errors: ActionErrors;
  onSubmit: () => void;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const formId = `action-${title.replace(/\W+/g, '-').toLowerCase()}`;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={title}
      description={description}
      size={size}
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant={tone === 'danger' ? 'danger' : 'primary'} loading={busy}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="space-y-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <FormError message={errors.form} />
        {children}
      </form>
    </Dialog>
  );
}

function useAction() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  async function run<T>(fn: () => Promise<T>, success: string): Promise<T | undefined> {
    setBusy(true);
    setErrors(NO_ERRORS);
    try {
      const out = await fn();
      await invalidateBilling(qc);
      toast.success(success);
      return out;
    } catch (err) {
      setErrors(toActionErrors(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, errors, setErrors, run };
}

// ------------------------------------------------------------------ renew / sell

export function RenewDialog({
  open,
  onOpenChange,
  member,
  defaultPlanId,
  renewalRequestId,
  onSold,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  member: { id: string; fullName: string; homeBranchId: string; nextRenewalStart: CalendarDate; hasHistory: boolean };
  /** Pre-selects a plan (one-click renewal of the same plan). */
  defaultPlanId?: string;
  /** Fulfils a renewal request from the member app: the sale closes it. */
  renewalRequestId?: string;
  onSold?: (sale: SaleResultDto) => void;
}) {
  const { can, session } = useApp();
  const router = useRouter();
  const plans = usePlans(false, open);
  const [draft, setDraft] = useState<SaleDraft>(() => emptySale(member.nextRenewalStart));
  const [key, rotateKey] = useActionKey(open);
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const { busy, errors, setErrors, run } = useAction();
  const currency = session.tenant?.currency ?? 'INR';

  useEffect(() => {
    if (open) {
      setDraft({ ...emptySale(member.nextRenewalStart), planId: defaultPlanId ?? '' });
      setConfirmDuplicate(false);
      setErrors(NO_ERRORS);
    }
  }, [open, member.nextRenewalStart, defaultPlanId, setErrors]);

  const plan = plans.data?.find((p) => p.id === draft.planId && p.isActive);
  const preview = salePreview(draft, plan, !member.hasHistory);

  async function submit(confirm: boolean, idempotencyKey: string) {
    if (!plan) {
      setErrors({ form: null, fields: { planId: 'Choose a plan' } });
      return;
    }
    const body = { ...saleBody(draft, preview?.total), confirmDuplicate: confirm, ...(renewalRequestId && { renewalRequestId }) };
    const out = await run(
      () => api.post<SaleResultDto>(`/members/${member.id}/subscriptions`, body, { idempotencyKey }),
      member.hasHistory ? 'Membership renewed' : 'Membership sold',
    );
    if (out) {
      onOpenChange(false);
      onSold?.(out);
      if (out.payment) router.push(`/payments/${out.payment.id}/receipt`);
    }
  }

  const duplicate = errors.code === 'POSSIBLE_DUPLICATE_SALE' && !confirmDuplicate;

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title={member.hasHistory ? 'Renew membership' : 'Sell a membership'}
      description={member.fullName}
      submitLabel={duplicate ? 'Yes, sell it again' : member.hasHistory ? 'Renew' : 'Sell membership'}
      busy={busy}
      errors={errors}
      size="lg"
      onSubmit={() => {
        if (duplicate) {
          // The body changes, so the confirmed sale is a new request with a new key.
          setConfirmDuplicate(true);
          setErrors(NO_ERRORS);
          void submit(true, rotateKey());
          return;
        }
        void submit(confirmDuplicate, key);
      }}
    >
      {plans.isPending ? (
        <p className="text-sm text-ink-muted">Loading plans…</p>
      ) : (
        <SaleSection
          draft={draft}
          onChange={setDraft}
          plans={plans.data ?? []}
          branchId={member.homeBranchId}
          firstMembership={!member.hasHistory}
          canRecordPayment={can('payments.record')}
          errors={errors.fields}
          currency={currency}
        />
      )}
    </ActionDialog>
  );
}

// ------------------------------------------------------------------ payment

export function PaymentDialog({
  open,
  onOpenChange,
  subscription,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  subscription: Pick<SubscriptionDto, 'id' | 'amountDue' | 'planName' | 'memberName'>;
}) {
  const { session } = useApp();
  const router = useRouter();
  const today = session.tenant!.today;
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<Method>('CASH');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState<string>(today);
  const [key] = useActionKey(open);
  const { busy, errors, setErrors, run } = useAction();
  const currency = session.tenant?.currency ?? 'INR';

  useEffect(() => {
    if (open) {
      setAmount(subscription.amountDue);
      setMethod('CASH');
      setReference('');
      setPaidOn(today);
      setErrors(NO_ERRORS);
    }
  }, [open, subscription.amountDue, today, setErrors]);

  async function submit() {
    const body = {
      subscriptionId: subscription.id,
      amount: amount.trim(),
      method,
      reference: reference.trim(),
      // Back-dated payments are stamped at midday so they land on that calendar day.
      ...(paidOn && paidOn !== today && { paidAt: `${paidOn}T12:00:00Z` }),
    };
    const out = await run(() => api.post<PaymentDto>('/payments', body, { idempotencyKey: key }), 'Payment recorded');
    if (out) {
      onOpenChange(false);
      router.push(`/payments/${out.id}/receipt`);
    }
  }

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record payment"
      description={`${subscription.memberName} · ${subscription.planName} · ${money(subscription.amountDue, currency)} due`}
      submitLabel="Record payment"
      busy={busy}
      errors={errors}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount received" required error={errors.fields.amount} hint="Less than the due = part payment">
          {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        </Field>
        <Field label="Method" required>
          {(p) => (
            <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as Method)}>
              {MANUAL_PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABEL[m]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Reference" error={errors.fields.reference} hint="UPI / transaction ID, cheque no.">
          {(p) => <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} />}
        </Field>
        <Field label="Received on" error={errors.fields.paidAt}>
          {(p) => <Input {...p} type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}
        </Field>
      </div>
    </ActionDialog>
  );
}

// ------------------------------------------------------------------ refund / reversal

export function RefundDialog({
  open,
  onOpenChange,
  payment,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  payment: PaymentDto;
}) {
  const { session } = useApp();
  const currency = session.tenant?.currency ?? 'INR';
  const refundable = (Number(payment.amount) - Number(payment.refunded)).toFixed(2);
  const [kind, setKind] = useState<'REFUND' | 'REVERSAL'>('REFUND');
  const [amount, setAmount] = useState(refundable);
  const [method, setMethod] = useState<Method>('CASH');
  const [reason, setReason] = useState('');
  const [key, rotateKey] = useActionKey(open);
  const { busy, errors, setErrors, run } = useAction();
  const originalMethod: Method = payment.method === 'GATEWAY' ? 'OTHER' : (payment.method as Method);

  function chooseKind(next: 'REFUND' | 'REVERSAL') {
    if (next === kind) return;
    setKind(next);
    setErrors(NO_ERRORS); // an error about the other kind no longer applies
    rotateKey(); // a different request deserves its own key
  }

  useEffect(() => {
    if (open) {
      setKind('REFUND');
      setAmount(refundable);
      setMethod(originalMethod);
      setReason('');
      setErrors(NO_ERRORS);
    }
  }, [open, refundable, originalMethod, setErrors]);

  async function submit() {
    // A reversal hands no money back; it is recorded against the original method.
    const body =
      kind === 'REVERSAL'
        ? { kind, amount: refundable, method: originalMethod, reason: reason.trim() }
        : { kind, amount: amount.trim(), method, reason: reason.trim() };
    const out = await run(
      () => api.post<PaymentDto>(`/payments/${payment.id}/refunds`, body, { idempotencyKey: key }),
      kind === 'REVERSAL' ? 'Payment reversed' : 'Refund recorded',
    );
    if (out) onOpenChange(false);
  }

  return (
    <ActionDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Refund or reverse payment"
      description={`${payment.receiptNo} · ${money(payment.amount, currency)} · ${money(refundable, currency)} can be returned`}
      submitLabel={kind === 'REVERSAL' ? 'Reverse payment' : 'Record refund'}
      tone="danger"
      busy={busy}
      errors={errors}
      onSubmit={() => void submit()}
    >
      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium text-ink">What happened?</legend>
        <Choice
          checked={kind === 'REFUND'}
          onChange={() => chooseKind('REFUND')}
          title="Money returned to the member"
          text="For a cancelled membership. The refunded part is written off, so the member does not owe it again."
        />
        <Choice
          checked={kind === 'REVERSAL'}
          onChange={() => chooseKind('REVERSAL')}
          title="Payment recorded by mistake"
          text="Voids the whole remaining amount. The balance becomes due again."
        />
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount" required error={errors.fields.amount}>
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={kind === 'REVERSAL' ? refundable : amount}
              disabled={kind === 'REVERSAL'}
              onChange={(e) => setAmount(e.target.value)}
            />
          )}
        </Field>
        {kind === 'REFUND' && (
          <Field label="Returned via" required>
            {(p) => (
              <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as Method)}>
                {MANUAL_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABEL[m]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )}
      </div>
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} />
    </ActionDialog>
  );
}

function Choice({ checked, onChange, title, text }: { checked: boolean; onChange: () => void; title: string; text: string }) {
  return (
    <label className="flex cursor-pointer gap-3 rounded-lg border border-line px-3 py-2.5 has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50/50">
      <input type="radio" className="mt-0.5 size-4 accent-brand-600" checked={checked} onChange={onChange} />
      <span>
        <span className="block text-sm font-medium text-ink">{title}</span>
        <span className="block text-[13px] text-ink-muted">{text}</span>
      </span>
    </label>
  );
}

function ReasonField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <Field label="Reason" required error={error} hint="Saved in the audit trail">
      {(p) => <Input {...p} value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

// ------------------------------------------------------------------ adjustments

type AdjustKind = 'freeze' | 'unfreeze' | 'extend' | 'cancel';

export function AdjustDialog({
  kind,
  onClose,
  subscription,
}: {
  kind: AdjustKind | null;
  onClose: () => void;
  subscription: SubscriptionDto;
}) {
  const { session } = useApp();
  const today = session.tenant!.today;
  const currency = session.tenant?.currency ?? 'INR';
  const open = kind !== null;
  const [days, setDays] = useState('7');
  const [startDate, setStartDate] = useState<string>(today);
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(true);
  const [key] = useActionKey(open);
  const { busy, errors, setErrors, run } = useAction();

  useEffect(() => {
    if (open) {
      setDays(kind === 'extend' ? '1' : '7');
      setStartDate(today > subscription.startDate ? today : subscription.startDate);
      setReason('');
      setWaive(true);
      setErrors(NO_ERRORS);
    }
  }, [open, kind, today, subscription.startDate, setErrors]);

  const cfg = {
    freeze: { title: 'Freeze membership', submit: 'Freeze', done: 'Membership frozen', tone: 'primary' as const },
    unfreeze: { title: 'End freeze', submit: 'End freeze', done: 'Freeze ended', tone: 'primary' as const },
    extend: { title: 'Extend membership', submit: 'Extend', done: 'Membership extended', tone: 'primary' as const },
    cancel: { title: 'Cancel membership', submit: 'Cancel membership', done: 'Membership cancelled', tone: 'danger' as const },
  }[kind ?? 'freeze'];

  async function submit() {
    const n = Number(days);
    const body =
      kind === 'freeze'
        ? { days: n, startDate, reason: reason.trim() }
        : kind === 'extend'
          ? { days: n, reason: reason.trim() }
          : kind === 'cancel'
            ? { reason: reason.trim(), waiveOutstanding: waive }
            : { reason: reason.trim() };
    const out = await run(
      () => api.post(`/subscriptions/${subscription.id}/${kind}`, body, { idempotencyKey: key }),
      cfg.done,
    );
    if (out) onClose();
  }

  return (
    <ActionDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={cfg.title}
      description={`${subscription.memberName} · ${subscription.planName} · ends ${formatDate(subscription.effectiveEndDate)}`}
      submitLabel={cfg.submit}
      tone={cfg.tone}
      busy={busy}
      errors={errors}
      onSubmit={() => void submit()}
    >
      {kind === 'freeze' && (
        <>
          <p className="text-sm text-ink-muted">
            The end date moves out by the frozen days. Used so far: {subscription.freezeCount} of{' '}
            {subscription.maxFreezeCount} freezes, {subscription.freezeDays} of {subscription.maxFreezeDays} days.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Start" required error={errors.fields.startDate}>
              {(p) => <Input {...p} type="date" min={today} value={startDate} onChange={(e) => setStartDate(e.target.value)} />}
            </Field>
            <Field label="Days" required error={errors.fields.days}>
              {(p) => <Input {...p} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />}
            </Field>
          </div>
        </>
      )}
      {kind === 'extend' && (
        <Field label="Extra days" required error={errors.fields.days} hint="For example, days the gym was closed">
          {(p) => <Input {...p} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />}
        </Field>
      )}
      {kind === 'unfreeze' && (
        <p className="text-sm text-ink-muted">
          The member can use the gym again from today. Unused frozen days come off the end date.
        </p>
      )}
      {kind === 'cancel' && (
        <>
          <p className="text-sm text-ink-muted">
            The membership stops counting as active. Payments stay on record; refund them separately if needed.
          </p>
          {subscription.amountDue !== '0.00' && (
            <label className="flex items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-brand-600"
                checked={waive}
                onChange={(e) => setWaive(e.target.checked)}
              />
              Write off the unpaid {money(subscription.amountDue, currency)}
            </label>
          )}
        </>
      )}
      <ReasonField value={reason} onChange={setReason} error={errors.fields.reason} />
    </ActionDialog>
  );
}

export type { AdjustKind };
