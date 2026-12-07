'use client';

import type { ExpenseDto, ExpenseListDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, Eye, Paperclip, Pencil, Plus, Search, Tags, Wallet } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { initialRange, RangePicker, type RangeValue } from '@/components/billing/range-picker';
import { CategoriesDialog } from '@/components/expenses/categories-dialog';
import { ExpenseDialog } from '@/components/expenses/expense-dialog';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { ActionMenu } from '@/components/ui/menu';
import { Badge, Card, CardHeader, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { formatDate, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { invalidateExpenses, useExpense, useExpenseCategories, useExpenses } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { cn } from '@/lib/utils';

function VoidDialog({ expense, onClose }: { expense: ExpenseDto; onClose: () => void }) {
  const qc = useQueryClient();
  const { session } = useApp();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title="Void this expense?"
      description={`${money(expense.amount, session.tenant?.currency ?? 'INR')} · ${expense.category.name} · ${formatDate(expense.expenseDate)}`}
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
                await api.post(`/expenses/${expense.id}/void`, { reason: reason.trim() });
                await invalidateExpenses(qc);
                toast.success('Expense voided');
                onClose();
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Void expense
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <p className="text-sm text-ink-muted">It stops counting in totals but stays on record with your reason. Nothing is deleted.</p>
        <Field label="Reason" required>
          {(p) => <Textarea {...p} className="min-h-20" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}

/** Spend by category: single-hue bars, amount printed at each row. */
function ByCategory({ summary, currency }: { summary: ExpenseListDto['summary']; currency: string }) {
  const max = Math.max(1, ...summary.byCategory.map((c) => Number(c.total)));
  const total = Number(summary.total) || 1;
  return (
    <ul className="space-y-3" aria-label="Spend by category">
      {summary.byCategory.map((c) => (
        <li key={c.categoryId} className="group">
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="truncate text-ink">{c.name}</span>
            <span className="shrink-0 text-ink-muted tabular-nums">
              <span className="font-medium text-ink">{money(c.total, currency)}</span> · {Math.round((Number(c.total) / total) * 100)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-subtle">
            <div className="h-2 rounded-full bg-brand-600 transition-colors group-hover:bg-brand-500" style={{ width: `${(Number(c.total) / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Opens the expense named in ?open=<id> (links from a trainer's pay). */
function OpenFromLink({ onOpen }: { onOpen: (e: ExpenseDto) => void }) {
  const params = useSearchParams();
  const router = useRouter();
  const id = params.get('open');
  const expense = useExpense(id);
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (expense.data && handled.current !== expense.data.id) {
      handled.current = expense.data.id;
      onOpen(expense.data);
      router.replace('/expenses');
    }
  }, [expense.data, onOpen, router]);
  return null;
}

export default function ExpensesPage() {
  const { can, session, branchId } = useApp();
  const today = session.tenant!.today;
  const currency = session.tenant?.currency ?? 'INR';
  const [range, setRange] = useState<RangeValue>(() => initialRange('this_month', today));
  const [categoryId, setCategoryId] = useState('');
  const [includeVoided, setIncludeVoided] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<{ expense: ExpenseDto | null } | null>(null);
  const [voiding, setVoiding] = useState<ExpenseDto | null>(null);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const q = useDebounced(search.trim());
  const allowed = can('expenses.read');
  const categories = useExpenseCategories(allowed);
  const expenses = useExpenses(
    {
      from: range.from,
      to: range.to,
      categoryId,
      q,
      includeVoided: includeVoided || undefined,
      branchId: branchId === 'all' ? undefined : branchId,
      page,
      pageSize: 25,
    },
    allowed,
  );
  useEffect(() => setPage(1), [range, categoryId, q, includeVoided, branchId]);

  if (!allowed) return <NoAccess message="Your role cannot view expenses." />;
  const manage = can('expenses.manage');

  const columns: Column<ExpenseDto>[] = [
    {
      key: 'what',
      header: 'Expense',
      cell: (e) => (
        <button type="button" className="group block min-w-0 text-left" onClick={() => setDialog({ expense: e })}>
          <p className={cn('truncate font-medium group-hover:text-brand-700', e.voidedAt ? 'text-ink-muted line-through' : 'text-ink')}>
            {e.vendor || e.category.name}
          </p>
          <p className="truncate text-xs text-ink-muted">
            {formatDate(e.expenseDate)}
            {e.vendor && ` · ${e.category.name}`}
          </p>
        </button>
      ),
    },
    { key: 'branch', header: 'Branch', hideBelow: 'lg', cell: (e) => <span className="text-ink-muted">{e.branch.name}</span> },
    {
      key: 'method',
      header: 'Paid by',
      hideBelow: 'md',
      cell: (e) => (
        <div>
          <p>{PAYMENT_METHOD_LABEL[e.method] ?? e.method}</p>
          {e.reference && <p className="max-w-40 truncate text-xs text-ink-muted">{e.reference}</p>}
        </div>
      ),
    },
    { key: 'by', header: 'Recorded by', hideBelow: 'xl', cell: (e) => <span className="text-ink-muted">{e.recordedBy ?? '—'}</span> },
    {
      key: 'files',
      header: 'Bill',
      hideBelow: 'sm',
      cell: (e) =>
        e.attachments.length ? (
          <span className="inline-flex items-center gap-1 text-ink-muted" title={e.attachments.map((a) => a.fileName).join(', ')}>
            <Paperclip className="size-3.5" aria-hidden /> {e.attachments.length}
            <span className="sr-only">files attached</span>
          </span>
        ) : (
          <span className="text-ink-faint">—</span>
        ),
    },
    {
      key: 'amount',
      header: 'Amount',
      className: 'text-right tabular-nums',
      cell: (e) => (
        <div>
          <p className={e.voidedAt ? 'text-ink-muted line-through' : 'font-medium text-ink'}>{money(e.amount, currency)}</p>
          {e.voidedAt && <Badge tone="danger">Voided</Badge>}
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (e) => (
        <ActionMenu
          label={`Actions for this expense`}
          actions={[
            { label: manage && !e.voidedAt && !e.payout ? 'Edit or attach bill' : 'View', icon: manage && !e.voidedAt && !e.payout ? <Pencil /> : <Eye />, onSelect: () => setDialog({ expense: e }) },
            { label: 'Void', icon: <Ban />, danger: true, onSelect: () => setVoiding(e), hidden: !manage || !!e.voidedAt || !!e.payout },
          ]}
        />
      ),
    },
  ];

  const summary = expenses.data?.summary;

  return (
    <>
      <Suspense>
        <OpenFromLink onOpen={(e) => setDialog({ expense: e })} />
      </Suspense>
      <PageHeader
        title="Expenses"
        description="What the gym spends, by the date it was paid."
        actions={
          manage && (
            <>
              <Button variant="secondary" onClick={() => setCategoriesOpen(true)}>
                <Tags /> Categories
              </Button>
              <Button onClick={() => setDialog({ expense: null })}>
                <Plus /> Add expense
              </Button>
            </>
          )
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card className="p-5">
          <p className="text-sm text-ink-muted">Spent in this period</p>
          <p className="mt-2 text-4xl font-semibold tracking-tight text-ink tabular-nums">{summary ? money(summary.total, currency) : '…'}</p>
          <p className="mt-1 text-sm text-ink-muted">{summary ? `${summary.count} ${summary.count === 1 ? 'expense' : 'expenses'}, voided ones excluded` : ''}</p>
        </Card>
        <Card>
          <CardHeader title="By category" />
          <div className="p-5">
            {!summary ? (
              <LoadingRows rows={3} />
            ) : summary.byCategory.length === 0 ? (
              <p className="text-sm text-ink-muted">Nothing spent in this period.</p>
            ) : (
              <ByCategory summary={summary} currency={currency} />
            )}
          </div>
        </Card>
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <RangePicker value={range} onChange={setRange} today={today} />
          <Select aria-label="Category" className="w-auto" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">All categories</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <label className="relative min-w-48 flex-1">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <Input className="pl-9" placeholder="Paid to, reference or notes" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <Checkbox label="Show voided" checked={includeVoided} onChange={(e) => setIncludeVoided(e.target.checked)} />
        </div>
        {expenses.isPending ? (
          <LoadingRows rows={6} />
        ) : expenses.isError ? (
          <ErrorState message={errorMessage(expenses.error)} onRetry={() => void expenses.refetch()} />
        ) : expenses.data.items.length === 0 ? (
          <EmptyState
            icon={Wallet}
            title="No expenses in this period"
            description="Record rent, bills and purchases to see where the money goes."
            action={
              manage && (
                <Button onClick={() => setDialog({ expense: null })}>
                  <Plus /> Add expense
                </Button>
              )
            }
          />
        ) : (
          <>
            <DataTable caption="Expenses" columns={columns} rows={expenses.data.items} rowKey={(e) => e.id} />
            <Pagination page={page} pageSize={25} total={expenses.data.total} onPage={setPage} />
          </>
        )}
      </Card>

      {dialog && <ExpenseDialog key={dialog.expense?.id ?? 'new'} initial={dialog.expense} onClose={() => setDialog(null)} />}
      {voiding && <VoidDialog expense={voiding} onClose={() => setVoiding(null)} />}
      {categoriesOpen && <CategoriesDialog onClose={() => setCategoriesOpen(false)} />}
    </>
  );
}
