'use client';

import { PAYMENT_METHODS, type PaymentDto } from '@fitmanager/shared';
import { ReceiptText, RotateCcw, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { RefundDialog } from '@/components/billing/dialogs';
import { initialRange, RangePicker, type RangeValue } from '@/components/billing/range-picker';
import { PaymentStatusBadge } from '@/components/billing/status';
import { Input, Select } from '@/components/ui/form';
import { ActionMenu } from '@/components/ui/menu';
import { Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { usePayments } from '@/lib/billing-queries';
import { formatDateTimeShort, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { useApp } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';

function Total({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="px-5 py-4">
      <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</p>
      <p className={`mt-1 text-xl font-semibold tabular-nums ${tone ?? 'text-ink'}`}>{value}</p>
    </div>
  );
}

export default function PaymentsPage() {
  const { can, session, branchId } = useApp();
  const today = session.tenant!.today;
  const currency = session.tenant?.currency ?? 'INR';
  const [range, setRange] = useState<RangeValue>(() => initialRange('today', today));
  const [method, setMethod] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [refunding, setRefunding] = useState<PaymentDto | null>(null);
  const q = useDebounced(search.trim());

  const payments = usePayments(
    { from: range.from, to: range.to, method, q, branchId: branchId === 'all' ? undefined : branchId, page, pageSize: 25 },
    can('payments.read'),
  );
  useEffect(() => setPage(1), [range, method, q, branchId]);

  if (!can('payments.read')) return <NoAccess message="Your role cannot view payments." />;

  const columns: Column<PaymentDto>[] = [
    {
      key: 'receipt',
      header: 'Receipt',
      cell: (p) => (
        <div>
          <Link href={`/payments/${p.id}/receipt`} className="font-medium text-brand-700 hover:underline">
            {p.receiptNo}
          </Link>
          <p className="text-xs text-ink-muted">{formatDateTimeShort(p.paidAt)}</p>
        </div>
      ),
    },
    {
      key: 'member',
      header: 'Member',
      cell: (p) => (
        <Link href={`/members/${p.memberId}`} className="group block min-w-0">
          <p className="truncate text-ink group-hover:text-brand-700">{p.memberName}</p>
          <p className="text-xs text-ink-muted">{p.planName}</p>
        </Link>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      hideBelow: 'md',
      cell: (p) => (
        <div>
          <p>{PAYMENT_METHOD_LABEL[p.method] ?? p.method}</p>
          {p.reference && <p className="max-w-40 truncate text-xs text-ink-muted">{p.reference}</p>}
        </div>
      ),
    },
    { key: 'by', header: 'Recorded by', hideBelow: 'lg', cell: (p) => <span className="text-ink-muted">{p.recordedByName ?? '—'}</span> },
    {
      key: 'amount',
      header: 'Amount',
      className: 'text-right tabular-nums',
      cell: (p) => (
        <div>
          <p className="font-medium text-ink">{money(p.amount, currency)}</p>
          {p.refunded !== '0.00' && <p className="text-xs text-danger-700">− {money(p.refunded, currency)}</p>}
        </div>
      ),
    },
    { key: 'status', header: 'Status', hideBelow: 'sm', cell: (p) => <PaymentStatusBadge status={p.status} /> },
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (p) => (
        <ActionMenu
          label={`Actions for ${p.receiptNo}`}
          actions={[
            { label: 'Refund or reverse', icon: <RotateCcw />, danger: true, onSelect: () => setRefunding(p), hidden: !can('payments.refund') || p.status === 'REFUNDED' || p.status === 'REVERSED' },
          ]}
        />
      ),
    },
  ];

  const summary = payments.data?.summary;

  return (
    <>
      <PageHeader title="Payments" description="Money received, by the day it was received in your gym’s timezone." />
      <Card className="mb-6">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <RangePicker value={range} onChange={setRange} today={today} />
          <Select aria-label="Method" className="w-auto" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABEL[m]}
              </option>
            ))}
          </Select>
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <Input className="pl-9" placeholder="Receipt no., member name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
        <div className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
          <Total label="Payments" value={summary ? String(summary.count) : '…'} />
          <Total label="Received" value={summary ? money(summary.gross, currency) : '…'} />
          <Total label="Refunded" value={summary ? money(summary.refunded, currency) : '…'} tone={summary && summary.refunded !== '0.00' ? 'text-danger-700' : undefined} />
          <Total label="Net collected" value={summary ? money(summary.net, currency) : '…'} tone="text-brand-700" />
        </div>
      </Card>
      <Card>
        {payments.isPending ? (
          <LoadingRows rows={6} />
        ) : payments.isError ? (
          <ErrorState message={errorMessage(payments.error)} onRetry={() => void payments.refetch()} />
        ) : payments.data.items.length === 0 ? (
          <EmptyState icon={ReceiptText} title="No payments in this period" description="Payments recorded at the desk appear here." />
        ) : (
          <>
            <DataTable caption="Payments" columns={columns} rows={payments.data.items} rowKey={(p) => p.id} />
            <Pagination page={page} pageSize={25} total={payments.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {refunding && <RefundDialog open onOpenChange={(o) => !o && setRefunding(null)} payment={refunding} />}
    </>
  );
}
