'use client';

import {
  ATTACHMENT_TYPES,
  MANUAL_PAYMENT_METHODS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_EXPENSE,
  type ExpenseAttachmentDto,
  type ExpenseDto,
} from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Dumbbell, FileText, ImageIcon, Paperclip, Trash2, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { api, errorMessage, newIdempotencyKey } from '@/lib/api';
import { toActionErrors, NO_ERRORS, type ActionErrors } from '@/lib/action-errors';
import { formatDate, formatDateTimeShort, formatMonth, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { invalidateExpenses, ok, useExpense, useExpenseCategories } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Opens a stored file in a new tab. Fetched with the session cookie, shown from a blob URL. */
async function openAttachment(expenseId: string, a: ExpenseAttachmentDto) {
  try {
    const blob = await api.blob(`/expenses/${expenseId}/attachments/${a.id}`);
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener';
    // PDFs download with their name; images open in a tab.
    if (a.contentType === 'application/pdf') link.download = a.fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    toast.error(errorMessage(err));
  }
}

function Attachments({ expense, editable }: { expense: ExpenseDto; editable: boolean }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const full = expense.attachments.length >= MAX_ATTACHMENTS_PER_EXPENSE;

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_ATTACHMENTS_PER_EXPENSE - expense.attachments.length;
    const list = [...files].slice(0, room);
    if (files.length > room) toast.error(`Only ${MAX_ATTACHMENTS_PER_EXPENSE} files per expense`);
    setUploading(true);
    try {
      for (const file of list) {
        if (file.size > MAX_ATTACHMENT_BYTES) {
          toast.error(`${file.name} is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`);
          continue;
        }
        try {
          const updated = await api.upload<ExpenseDto>(`/expenses/${expense.id}/attachments`, file);
          qc.setQueryData(ok.expense(expense.id), updated);
        } catch (err) {
          toast.error(`${file.name}: ${errorMessage(err)}`);
        }
      }
      await invalidateExpenses(qc);
    } finally {
      setUploading(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <section aria-label="Receipts and bills" className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-ink">Receipts and bills</h3>
        {editable && (
          <>
            <input
              ref={input}
              type="file"
              className="sr-only"
              accept={Object.keys(ATTACHMENT_TYPES).join(',')}
              multiple
              onChange={(e) => void upload(e.target.files)}
              aria-label="Upload a receipt"
            />
            <Button variant="secondary" size="sm" loading={uploading} disabled={full} onClick={() => input.current?.click()}>
              <Upload /> Upload
            </Button>
          </>
        )}
      </div>
      {expense.attachments.length === 0 ? (
        <p className="text-sm text-ink-muted">
          {editable ? `Photos (JPEG, PNG) or PDFs, up to ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB each. Photo location data is removed.` : 'No files.'}
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {expense.attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              {a.contentType === 'application/pdf' ? (
                <FileText className="size-4 shrink-0 text-ink-muted" aria-hidden />
              ) : (
                <ImageIcon className="size-4 shrink-0 text-ink-muted" aria-hidden />
              )}
              <button type="button" className="min-w-0 flex-1 truncate text-left text-brand-700 hover:underline" onClick={() => void openAttachment(expense.id, a)}>
                {a.fileName}
              </button>
              <span className="shrink-0 text-xs text-ink-muted">{fileSize(a.size)}</span>
              {editable && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={`Remove ${a.fileName}`}
                  loading={removing === a.id}
                  onClick={async () => {
                    setRemoving(a.id);
                    try {
                      const updated = await api.delete<ExpenseDto>(`/expenses/${expense.id}/attachments/${a.id}`);
                      qc.setQueryData(ok.expense(expense.id), updated);
                      await invalidateExpenses(qc);
                    } catch (err) {
                      toast.error(errorMessage(err));
                    } finally {
                      setRemoving(null);
                    }
                  }}
                >
                  {removing === a.id ? null : <Trash2 />}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A read-only summary, for voided expenses and trainer payouts. */
function ExpenseSummary({ e }: { e: ExpenseDto }) {
  const { session } = useApp();
  const rows: [string, string][] = [
    ['Amount', money(e.amount, session.tenant?.currency ?? 'INR')],
    ['Date', formatDate(e.expenseDate)],
    ['Category', e.category.name],
    ['Branch', e.branch.name],
    ['Paid by', PAYMENT_METHOD_LABEL[e.method] ?? e.method],
    ['Paid to', e.vendor || '—'],
    ['Reference', e.reference || '—'],
    ['Recorded by', `${e.recordedBy ?? '—'}, ${formatDateTimeShort(e.createdAt)}`],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">{k}</dt>
          <dd className="mt-0.5 text-ink">{v}</dd>
        </div>
      ))}
      {e.notes && (
        <div className="sm:col-span-2">
          <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">Notes</dt>
          <dd className="mt-0.5 whitespace-pre-line text-ink">{e.notes}</dd>
        </div>
      )}
    </dl>
  );
}

/**
 * Add an expense (initial = null) or view/edit one. After adding, the dialog stays open on the
 * new expense so receipts can be attached straight away.
 */
export function ExpenseDialog({ initial, onClose }: { initial: ExpenseDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { can, session } = useApp();
  const today = session.tenant!.today;
  const [id, setId] = useState<string | null>(initial?.id ?? null);
  const live = useExpense(id);
  const e = live.data ?? (initial && initial.id === id ? initial : null);
  const categories = useExpenseCategories();
  const [key] = useState(newIdempotencyKey);
  const [branchId, setBranchId] = useState(initial?.branch.id ?? (session.branches[0]?.id ?? ''));
  const [categoryId, setCategoryId] = useState(initial?.category.id ?? '');
  const [amount, setAmount] = useState(initial?.amount ?? '');
  const [expenseDate, setExpenseDate] = useState<string>(initial?.expenseDate ?? today);
  const [vendor, setVendor] = useState(initial?.vendor ?? '');
  const [method, setMethod] = useState<string>(initial?.method ?? 'CASH');
  const [reference, setReference] = useState(initial?.reference ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);

  const manage = can('expenses.manage');
  const locked = !!e && (!!e.voidedAt || !!e.payout);
  const editable = manage && !locked;
  const choosable = (categories.data ?? []).filter((c) => !c.systemKey && (c.isActive || c.id === categoryId));
  const firstChoice = choosable[0]?.id;
  useEffect(() => {
    if (!categoryId && firstChoice) setCategoryId(firstChoice);
  }, [categoryId, firstChoice]);

  const title = !id ? 'Add an expense' : locked || !manage ? 'Expense' : 'Edit expense';

  async function save() {
    setBusy(true);
    setErrors(NO_ERRORS);
    const body = { branchId, categoryId, amount, expenseDate, vendor, method, reference, notes };
    try {
      if (id) {
        const updated = await api.put<ExpenseDto>(`/expenses/${id}`, body);
        qc.setQueryData(ok.expense(id), updated);
        await invalidateExpenses(qc);
        toast.success('Expense updated');
        onClose();
      } else {
        const created = await api.post<ExpenseDto>('/expenses', body, { idempotencyKey: key });
        qc.setQueryData(ok.expense(created.id), created);
        await invalidateExpenses(qc);
        toast.success('Expense added. Attach the bill if you have it.');
        setId(created.id);
      }
    } catch (err) {
      setErrors(toActionErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={title}
      description={e?.voidedAt ? undefined : e ? `${e.category.name} · ${formatDate(e.expenseDate)}` : undefined}
      size="lg"
      footer={
        editable ? (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              {id && !initial ? 'Done' : 'Cancel'}
            </Button>
            <Button loading={busy} onClick={() => void save()} disabled={!categoryId}>
              {id ? 'Save changes' : 'Add expense'}
            </Button>
          </>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        )
      }
    >
      <div className="space-y-5">
        {e?.voidedAt && (
          <div className="rounded-lg border border-danger-600/20 bg-danger-50 px-3 py-2.5 text-sm text-danger-700">
            Voided {formatDateTimeShort(e.voidedAt)}: {e.voidReason}
          </div>
        )}
        {e?.payout && (
          <div className="flex items-start gap-2 rounded-lg bg-info-50 px-3 py-2.5 text-sm text-info-700">
            <Dumbbell className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              Pay for {e.payout.trainerName}, {formatMonth(e.payout.month)}. Change or void it from the{' '}
              <Link href={`/trainers/${e.payout.trainerId}`} className="font-medium underline">
                trainer’s pay
              </Link>
              .
            </p>
          </div>
        )}
        {!editable && e ? (
          <ExpenseSummary e={e} />
        ) : (
          <>
            <FormError message={errors.form} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount" required error={errors.fields.amount}>
                {(p) => <Input {...p} inputMode="decimal" autoFocus={!id} value={amount} onChange={(ev) => setAmount(ev.target.value.trim())} />}
              </Field>
              <Field label="Date" required error={errors.fields.expenseDate}>
                {(p) => <Input {...p} type="date" max={today} value={expenseDate} onChange={(ev) => setExpenseDate(ev.target.value)} />}
              </Field>
              <Field label="Category" required error={errors.fields.categoryId}>
                {(p) => (
                  <Select {...p} value={categoryId} onChange={(ev) => setCategoryId(ev.target.value)} disabled={choosable.length === 0}>
                    {choosable.length === 0 && (
                      <option value="">{categories.isPending ? 'Loading…' : categories.isError ? 'Could not load categories' : 'No categories'}</option>
                    )}
                    {choosable.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Branch" required error={errors.fields.branchId}>
                {(p) => (
                  <Select {...p} value={branchId} onChange={(ev) => setBranchId(ev.target.value)}>
                    {session.branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Paid to" error={errors.fields.vendor} hint="Shop, landlord or supplier">
                {(p) => <Input {...p} maxLength={120} value={vendor} onChange={(ev) => setVendor(ev.target.value)} />}
              </Field>
              <Field label="Paid by" required error={errors.fields.method}>
                {(p) => (
                  <Select {...p} value={method} onChange={(ev) => setMethod(ev.target.value)}>
                    {MANUAL_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {PAYMENT_METHOD_LABEL[m]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Reference" error={errors.fields.reference} hint="Bill no., UTR — optional" className="sm:col-span-2">
                {(p) => <Input {...p} maxLength={100} value={reference} onChange={(ev) => setReference(ev.target.value)} />}
              </Field>
            </div>
            <Field label="Notes" error={errors.fields.notes}>
              {(p) => <Textarea {...p} className="min-h-20" maxLength={1000} value={notes} onChange={(ev) => setNotes(ev.target.value)} />}
            </Field>
          </>
        )}
        {e ? (
          <Attachments expense={e} editable={editable} />
        ) : (
          <p className="flex items-center gap-2 text-sm text-ink-muted">
            <Paperclip className="size-4" aria-hidden /> You can attach the bill after adding the expense.
          </p>
        )}
      </div>
    </Dialog>
  );
}
