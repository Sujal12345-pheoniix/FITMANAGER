'use client';

import { renewalStartDate, type SubscriptionDto, type SubscriptionFilter } from '@fitmanager/shared';
import { CalendarClock, MessageSquarePlus, RotateCcw, Search } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { RenewDialog } from '@/components/billing/dialogs';
import { Countdown, SubscriptionStatusBadge } from '@/components/billing/status';
import { SubscriptionActions } from '@/components/billing/subscription-actions';
import { SendMessageDialog } from '@/components/messaging/send-dialog';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { useSubscriptions } from '@/lib/billing-queries';
import { formatDate, money } from '@/lib/format';
import { useApp } from '@/lib/session';
import { cn } from '@/lib/utils';
import { useDebounced } from '@/lib/use-debounced';

const FILTERS: { value: SubscriptionFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'expiring_today', label: 'Expiring today' },
  { value: 'expiring_3', label: 'In 3 days' },
  { value: 'expiring_7', label: 'In 7 days' },
  { value: 'expiring_15', label: 'In 15 days' },
  { value: 'expiring_30', label: 'In 30 days' },
  { value: 'expired', label: 'Expired' },
  { value: 'pending_payment', label: 'Pending payment' },
];

const SORTS = [
  { value: 'expiry_asc', label: 'Expiry: soonest' },
  { value: 'expiry_desc', label: 'Expiry: latest' },
  { value: 'start_desc', label: 'Newest sale' },
  { value: 'due_desc', label: 'Highest due' },
] as const;

function SubscriptionsPageInner() {
  const { can, branchId, session } = useApp();
  const searchParams = useSearchParams();
  const [filter, setFilter] = useState<SubscriptionFilter>(() => {
    const f = searchParams.get('filter');
    return FILTERS.find((x) => x.value === f)?.value ?? 'all';
  });
  const [sort, setSort] = useState<(typeof SORTS)[number]['value']>('expiry_asc');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [renewing, setRenewing] = useState<SubscriptionDto | null>(null);
  const [messaging, setMessaging] = useState(false);
  const q = useDebounced(search.trim());
  const currency = session.tenant?.currency ?? 'INR';
  const today = session.tenant!.today;

  const subs = useSubscriptions({ filter, sort, q, branchId: branchId === 'all' ? undefined : branchId, page, pageSize: 25 });
  useEffect(() => setPage(1), [filter, sort, q, branchId]);

  if (!can('subscriptions.read')) return <NoAccess message="Your role cannot view memberships." />;

  const canSell = can('subscriptions.sell');
  const columns: Column<SubscriptionDto>[] = [
    {
      key: 'member',
      header: 'Member',
      cell: (s) => (
        <Link href={`/members/${s.memberId}`} className="group block min-w-0">
          <p className="truncate font-medium text-ink group-hover:text-brand-700">{s.memberName}</p>
          <p className="text-xs text-ink-muted tabular-nums">{s.memberPhone}</p>
        </Link>
      ),
    },
    {
      key: 'plan',
      header: 'Plan',
      hideBelow: 'md',
      cell: (s) => (
        <div>
          <p className="text-ink">{s.planName}</p>
          <p className="text-xs whitespace-nowrap text-ink-muted">from {formatDate(s.startDate)}</p>
        </div>
      ),
    },
    {
      key: 'expiry',
      header: 'Expiry',
      cell: (s) => (
        <div>
          <p className="whitespace-nowrap text-ink">{formatDate(s.effectiveEndDate)}</p>
          {s.state === 'ACTIVE' && s.status !== 'UPCOMING' && <Countdown days={s.daysLeft} className="text-xs" />}
        </div>
      ),
    },
    {
      key: 'paid',
      header: 'Paid',
      hideBelow: 'lg',
      className: 'text-right tabular-nums',
      cell: (s) => (
        <div className="whitespace-nowrap">
          <p className="text-ink">{money(s.amountPaid, currency)}</p>
          <p className="text-xs text-ink-muted">of {money(s.finalAmount, currency)}</p>
        </div>
      ),
    },
    {
      key: 'due',
      header: 'Due',
      hideBelow: 'sm',
      className: 'text-right tabular-nums',
      cell: (s) => (s.amountDue === '0.00' ? <span className="text-ink-faint">—</span> : <span className="font-medium text-warn-700">{money(s.amountDue, currency)}</span>),
    },
    { key: 'status', header: 'Status', hideBelow: 'sm', cell: (s) => <SubscriptionStatusBadge status={s.status} /> },
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (s) => (
        <div className="flex items-center justify-end gap-1">
          {canSell && s.state === 'ACTIVE' && (filter.startsWith('expir') || s.daysLeft <= 30) && (
            <Button variant="secondary" size="sm" onClick={() => setRenewing(s)} aria-label={`Renew ${s.memberName}`}>
              <RotateCcw /> <span className="hidden sm:inline">Renew</span>
            </Button>
          )}
          <SubscriptionActions sub={s} />
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Memberships"
        description="Every membership sold, with expiry and balance. Renew in one click."
        actions={
          can('notifications.send') &&
          filter !== 'all' && (
            <Button variant="secondary" onClick={() => setMessaging(true)}>
              <MessageSquarePlus /> Message these members
            </Button>
          )
        }
      />
      <Card>
        <div className="flex gap-1.5 overflow-x-auto border-b border-line px-4 py-3" role="tablist" aria-label="Filter memberships">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              role="tab"
              aria-selected={filter === f.value}
              onClick={() => setFilter(f.value)}
              className={cn(
                'rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
                filter === f.value ? 'bg-graphite-900 text-white' : 'text-ink-muted hover:bg-subtle hover:text-ink',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <Input className="pl-9" placeholder="Search name, phone or member ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <Select aria-label="Sort" className="w-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
        {subs.isPending ? (
          <LoadingRows rows={6} />
        ) : subs.isError ? (
          <ErrorState message={errorMessage(subs.error)} onRetry={() => void subs.refetch()} />
        ) : subs.data.items.length === 0 ? (
          <EmptyState
            icon={CalendarClock}
            title="Nothing here"
            description={filter === 'all' && !q ? 'Memberships appear here once you sell one.' : 'No memberships match this filter.'}
          />
        ) : (
          <>
            <DataTable caption="Memberships" columns={columns} rows={subs.data.items} rowKey={(s) => s.id} />
            <Pagination page={page} pageSize={25} total={subs.data.total} onPage={setPage} />
          </>
        )}
      </Card>
      {renewing && (
        <RenewDialog
          open
          onOpenChange={(o) => !o && setRenewing(null)}
          defaultPlanId={renewing.planId}
          member={{
            id: renewing.memberId,
            fullName: renewing.memberName,
            homeBranchId: renewing.branchId,
            nextRenewalStart: renewalStartDate(renewing.effectiveEndDate, today),
            hasHistory: true,
          }}
        />
      )}
      {messaging && filter !== 'all' && (
        <SendMessageDialog
          open
          onOpenChange={setMessaging}
          recipients={{ subscriptionFilter: filter, ...(branchId !== 'all' && { branchId }) }}
          recipientLabel={`Members in “${FILTERS.find((f) => f.value === filter)?.label}”${
            branchId !== 'all' ? ` at ${session.branches.find((b) => b.id === branchId)?.name ?? 'this branch'}` : ''
          } (the search box is not applied)`}
        />
      )}
    </>
  );
}

export default function SubscriptionsPage() {
  return (
    <Suspense>
      <SubscriptionsPageInner />
    </Suspense>
  );
}
