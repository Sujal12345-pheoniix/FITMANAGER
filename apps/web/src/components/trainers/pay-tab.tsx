'use client';

import { MANUAL_PAYMENT_METHODS, sumMoney, type TrainerDetailDto, type TrainerPayoutDto, type TrainerPayStatementDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { Badge, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage, newIdempotencyKey } from '@/lib/api';
import { toActionErrors, NO_ERRORS, type ActionErrors } from '@/lib/action-errors';
import { formatDate, formatMonth, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { invalidateTrainers, useTrainerPay } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';
import { MonthInput } from './sessions-tab';

const AMOUNT_RE = /^-?\d{1,10}(\.\d{1,2})?$/;

function monthName(month: string) {
  return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
}

function Line({ label, sub, value, strong }: { label: string; sub?: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <div>
        <p className={strong ? 'font-semibold text-ink' : 'text-ink'}>{label}</p>
        {sub && <p className="text-xs text-ink-muted">{sub}</p>}
      </div>
      <p className={strong ? 'text-lg font-semibold text-ink tabular-nums' : 'text-ink tabular-nums'}>{value}</p>
    </div>
  );
}

function PayoutDialog({ trainer, statement, onClose }: { trainer: TrainerDetailDto; statement: TrainerPayStatementDto; onClose: () => void }) {
  const qc = useQueryClient();
  const { session } = useApp();
  const currency = session.tenant?.currency ?? 'INR';
  const [key] = useState(newIdempotencyKey);
  const [salary, setSalary] = useState(statement.salary);
  const [adjustment, setAdjustment] = useState('0');
  const [adjustmentNote, setAdjustmentNote] = useState('');
  const [paidOn, setPaidOn] = useState<string>(session.tenant!.today);
  const [method, setMethod] = useState<(typeof MANUAL_PAYMENT_METHODS)[number]>('BANK_TRANSFER');
  const [reference, setReference] = useState('');
  const [branchId, setBranchId] = useState(
    session.branches.some((b) => b.id === trainer.homeBranch.id) ? trainer.homeBranch.id : (session.branches[0]?.id ?? ''),
  );
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  const valid = AMOUNT_RE.test(salary) && !salary.startsWith('-') && AMOUNT_RE.test(adjustment || '0');
  const total = valid ? sumMoney([salary, statement.completedUnpaid.amount, adjustment || '0']) : null;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={`Pay ${trainer.fullName} for ${monthName(statement.month)}`}
      description="Recorded as a ‘Trainer pay’ expense. The completed sessions are marked paid."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!valid || total === null || Number(total) < 0}
            onClick={async () => {
              setBusy(true);
              setErrors(NO_ERRORS);
              try {
                await api.post(
                  `/trainers/${trainer.id}/payouts`,
                  { month: statement.month, salary, adjustment: adjustment || '0', adjustmentNote, paidOn, method, reference, branchId },
                  { idempotencyKey: key },
                );
                await invalidateTrainers(qc);
                toast.success(`Payout of ${money(total, currency)} recorded`);
                onClose();
              } catch (err) {
                setErrors(toActionErrors(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Record {total !== null && Number(total) >= 0 ? money(total, currency) : 'payout'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors.form} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Salary for the month" required error={errors.fields.salary} hint="Change it for a part month.">
            {(p) => <Input {...p} inputMode="decimal" value={salary} onChange={(e) => setSalary(e.target.value.trim())} />}
          </Field>
          <Field
            label="Bonus or deduction"
            error={errors.fields.adjustment}
            hint="Negative for a deduction, e.g. -500."
          >
            {(p) => <Input {...p} inputMode="decimal" value={adjustment} onChange={(e) => setAdjustment(e.target.value.trim())} />}
          </Field>
        </div>
        {adjustment && adjustment !== '0' && (
          <Field label="Reason for the bonus or deduction" error={errors.fields.adjustmentNote}>
            {(p) => <Input {...p} maxLength={200} value={adjustmentNote} onChange={(e) => setAdjustmentNote(e.target.value)} />}
          </Field>
        )}
        <div className="rounded-lg bg-canvas px-4 py-2 text-sm">
          <Line label="Salary" value={valid ? money(salary, currency) : '—'} />
          <Line
            label="Completed sessions"
            sub={`${statement.completedUnpaid.count} not yet paid`}
            value={money(statement.completedUnpaid.amount, currency)}
          />
          {adjustment && adjustment !== '0' && <Line label="Bonus / deduction" value={valid ? money(adjustment, currency) : '—'} />}
          <div className="border-t border-line">
            <Line label="Total" value={total === null ? '—' : money(total, currency)} strong />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Paid on" required error={errors.fields.paidOn}>
            {(p) => <Input {...p} type="date" max={session.tenant!.today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />}
          </Field>
          <Field label="Method" required error={errors.fields.method}>
            {(p) => (
              <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
                {MANUAL_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABEL[m]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Reference" error={errors.fields.reference} hint="UTR, cheque no. — optional">
            {(p) => <Input {...p} maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />}
          </Field>
          <Field label="Book to branch" required error={errors.fields.branchId}>
            {(p) => (
              <Select {...p} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                {session.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

function VoidPayoutDialog({ payout, onClose }: { payout: TrainerPayoutDto; onClose: () => void }) {
  const qc = useQueryClient();
  const { session } = useApp();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title="Void this payout?"
      description={`${money(payout.total, session.tenant?.currency ?? 'INR')} for ${monthName(payout.month)}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={reason.trim().length < 3}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await api.post(`/trainers/payouts/${payout.id}/void`, { reason: reason.trim() });
                await invalidateTrainers(qc);
                toast.success('Payout voided');
                onClose();
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Void payout
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <p className="text-sm text-ink-muted">
          The expense is voided too and the month’s sessions become unpaid again, so you can record the payout correctly. Nothing is deleted.
        </p>
        <Field label="Reason" required>
          {(p) => <Textarea {...p} className="min-h-20" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}

export function PayTab({ trainer }: { trainer: TrainerDetailDto }) {
  const { can, session } = useApp();
  const currency = session.tenant?.currency ?? 'INR';
  const thisMonth = session.tenant!.today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [paying, setPaying] = useState(false);
  const [voiding, setVoiding] = useState<TrainerPayoutDto | null>(null);
  const pay = useTrainerPay(trainer.id, month, true);
  const canRecord = can('expenses.manage');

  const historyColumns: Column<TrainerPayoutDto>[] = [
    { key: 'month', header: 'Month', cell: (p) => <span className="font-medium text-ink">{formatMonth(p.month)}</span> },
    {
      key: 'breakdown',
      header: 'Breakdown',
      hideBelow: 'md',
      cell: (p) => (
        <span className="text-ink-muted tabular-nums">
          {money(p.salary, currency)} + {p.sessionCount} {p.sessionCount === 1 ? 'session' : 'sessions'} {money(p.sessionAmount, currency)}
          {p.adjustment !== '0.00' && ` ${p.adjustment.startsWith('-') ? '−' : '+'} ${money(p.adjustment.replace('-', ''), currency)}`}
        </span>
      ),
    },
    { key: 'paid', header: 'Paid on', hideBelow: 'sm', cell: (p) => `${formatDate(p.paidOn)} · ${PAYMENT_METHOD_LABEL[p.method] ?? p.method}` },
    {
      key: 'total',
      header: 'Total',
      className: 'text-right tabular-nums',
      cell: (p) => <span className={p.voidedAt ? 'text-ink-muted line-through' : 'font-medium text-ink'}>{money(p.total, currency)}</span>,
    },
    { key: 'status', header: '', cell: (p) => (p.voidedAt ? <span title={p.voidReason ?? undefined}><Badge>Voided</Badge></span> : <Badge tone="success">Paid</Badge>) },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <MonthInput value={month} onChange={setMonth} />
      </div>
      {pay.isPending ? (
        <LoadingRows />
      ) : pay.isError ? (
        <ErrorState message={errorMessage(pay.error)} onRetry={() => void pay.refetch()} />
      ) : (
        <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <section aria-label={`Pay for ${monthName(month)}`}>
            <h3 className="mb-1 text-sm font-semibold text-ink">{monthName(month)}</h3>
            {pay.data.payout ? (
              <div className="text-sm">
                <Line label="Salary" value={money(pay.data.payout.salary, currency)} />
                <Line label="Sessions" sub={`${pay.data.payout.sessionCount} completed`} value={money(pay.data.payout.sessionAmount, currency)} />
                {pay.data.payout.adjustment !== '0.00' && (
                  <Line label="Bonus / deduction" sub={pay.data.payout.adjustmentNote || undefined} value={money(pay.data.payout.adjustment, currency)} />
                )}
                <div className="border-t border-line">
                  <Line label="Paid" sub={`${formatDate(pay.data.payout.paidOn)} · ${PAYMENT_METHOD_LABEL[pay.data.payout.method] ?? pay.data.payout.method}`} value={money(pay.data.payout.total, currency)} strong />
                </div>
                {pay.data.completedUnpaid.count > 0 && (
                  <p className="mt-2 rounded-lg bg-warn-50 px-3 py-2 text-warn-700">
                    {pay.data.completedUnpaid.count} session{pay.data.completedUnpaid.count === 1 ? ' was' : 's were'} completed after this payout
                    ({money(pay.data.completedUnpaid.amount, currency)}). Void and record again to include {pay.data.completedUnpaid.count === 1 ? 'it' : 'them'}.
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {can('expenses.read') && (
                    <Button variant="secondary" size="sm" asChild>
                      <Link href={`/expenses?open=${pay.data.payout.expenseId}`}>
                        <Wallet /> View expense
                      </Link>
                    </Button>
                  )}
                  {canRecord && (
                    <Button variant="ghost" size="sm" className="text-danger-700" onClick={() => setVoiding(pay.data.payout)}>
                      <Ban /> Void payout
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-sm">
                <Line label="Salary" value={money(pay.data.salary, currency)} />
                <Line label="Completed sessions" sub={`${pay.data.completedUnpaid.count} not yet paid`} value={money(pay.data.completedUnpaid.amount, currency)} />
                <div className="border-t border-line">
                  <Line label="Due" value={money(pay.data.due, currency)} strong />
                </div>
                {pay.data.scheduled > 0 && (
                  <p className="mt-1 text-xs text-ink-muted">
                    {pay.data.scheduled} more session{pay.data.scheduled === 1 ? ' is' : 's are'} scheduled. Sessions count once marked completed.
                  </p>
                )}
                {canRecord &&
                  (month > thisMonth ? (
                    <p className="mt-3 text-ink-muted">A month that hasn’t started can’t be paid yet.</p>
                  ) : (
                    <Button className="mt-4" onClick={() => setPaying(true)}>
                      <Wallet /> Record payout
                    </Button>
                  ))}
              </div>
            )}
          </section>
          <section aria-label="Payout history">
            <h3 className="mb-2 text-sm font-semibold text-ink">Payout history</h3>
            {pay.data.history.length === 0 ? (
              <p className="text-sm text-ink-muted">No payouts recorded yet.</p>
            ) : (
              <div className="-mx-5 border-t border-line">
                <DataTable caption="Payout history" columns={historyColumns} rows={pay.data.history} rowKey={(p) => p.id} />
              </div>
            )}
          </section>
        </div>
      )}
      {paying && pay.data && <PayoutDialog trainer={trainer} statement={pay.data} onClose={() => setPaying(false)} />}
      {voiding && <VoidPayoutDialog payout={voiding} onClose={() => setVoiding(null)} />}
    </>
  );
}
