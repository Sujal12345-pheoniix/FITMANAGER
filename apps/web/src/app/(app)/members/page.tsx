'use client';

import { MEMBER_STATUS_FILTERS, type MemberListItemDto, type MemberListQuery } from '@fitmanager/shared';
import { Download, Search, Upload, UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { Countdown, MemberStatusBadge } from '@/components/billing/status';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { errorMessage, qs } from '@/lib/api';
import { useMembers, usePlans } from '@/lib/billing-queries';
import { formatDate, MEMBER_STATUS, money } from '@/lib/format';
import { useApp } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';

const SORTS: { value: MemberListQuery['sort']; label: string }[] = [
  { value: 'joined_desc', label: 'Newest first' },
  { value: 'joined_asc', label: 'Oldest first' },
  { value: 'expiry_asc', label: 'Expiry: soonest' },
  { value: 'expiry_desc', label: 'Expiry: latest' },
  { value: 'name_asc', label: 'Name A–Z' },
];

function MembersPageInner() {
  const { can, branchId, session } = useApp();
  const router = useRouter();
  const [search, setSearch] = useState('');
  const searchParams = useSearchParams();
  const [status, setStatus] = useState(() => {
    const s = searchParams.get('status') ?? '';
    return (MEMBER_STATUS_FILTERS as readonly string[]).includes(s) ? s : '';
  });
  const [planId, setPlanId] = useState('');
  const [sort, setSort] = useState<MemberListQuery['sort']>('joined_desc');
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());
  const currency = session.tenant?.currency ?? 'INR';

  const params = {
    q,
    status,
    planId,
    sort,
    archived: archived ? 'true' : undefined,
    branchId: branchId === 'all' ? undefined : branchId,
    page,
    pageSize: 20,
  };
  const members = useMembers(params);
  const plans = usePlans(true, can('plans.read'));

  useEffect(() => setPage(1), [q, status, planId, sort, archived, branchId]);

  if (!can('members.read')) return <NoAccess message="Your role cannot view members." />;

  const columns: Column<MemberListItemDto>[] = [
    {
      key: 'member',
      header: 'Member',
      cell: (m) => (
        <Link href={`/members/${m.id}`} className="group block min-w-0">
          <p className="truncate font-medium text-ink group-hover:text-brand-700">{m.fullName}</p>
          <p className="text-xs text-ink-muted tabular-nums">
            {m.memberCode} · {m.phone}
          </p>
        </Link>
      ),
    },
    {
      key: 'plan',
      header: 'Plan',
      hideBelow: 'md',
      cell: (m) => <span className="text-ink-muted">{m.current?.planName ?? '—'}</span>,
    },
    {
      key: 'expiry',
      header: 'Expiry',
      hideBelow: 'sm',
      cell: (m) =>
        m.current ? (
          <div>
            <p className="text-ink">{formatDate(m.current.effectiveEndDate)}</p>
            <Countdown days={m.current.daysLeft} className="text-xs" />
          </div>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      key: 'due',
      header: 'Due',
      hideBelow: 'lg',
      className: 'text-right',
      cell: (m) =>
        m.totalDue === '0.00' ? (
          <span className="text-ink-faint">—</span>
        ) : (
          <span className="font-medium text-warn-700 tabular-nums">{money(m.totalDue, currency)}</span>
        ),
    },
    { key: 'status', header: 'Status', cell: (m) => <MemberStatusBadge status={m.status} /> },
  ];

  const exportHref = `/api/v1/members/export${qs({ ...params, page: undefined, pageSize: undefined })}`;

  return (
    <>
      <PageHeader
        title="Members"
        description="Everyone registered at your gym, with their current membership."
        actions={
          <>
            {can('members.import') && (
              <Button variant="secondary" asChild>
                <Link href="/members/import">
                  <Upload /> Import
                </Link>
              </Button>
            )}
            {can('members.export') && (
              <Button variant="secondary" asChild>
                <a href={exportHref} download>
                  <Download /> Export CSV
                </a>
              </Button>
            )}
            {can('members.write') && (
              <Button asChild>
                <Link href="/members/new">
                  <UserPlus /> Add member
                </Link>
              </Button>
            )}
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search members</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <Input
              className="pl-9"
              placeholder="Search name, phone or member ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <Select aria-label="Status" className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {MEMBER_STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>
                {MEMBER_STATUS[s].label}
              </option>
            ))}
          </Select>
          {plans.data && (
            <Select aria-label="Plan" className="w-auto" value={planId} onChange={(e) => setPlanId(e.target.value)}>
              <option value="">All plans</option>
              {plans.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          )}
          <Select
            aria-label="Sort"
            className="w-auto"
            value={sort}
            onChange={(e) => setSort(e.target.value as MemberListQuery['sort'])}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <input
              type="checkbox"
              className="size-4 accent-brand-600"
              checked={archived}
              onChange={(e) => setArchived(e.target.checked)}
            />
            Archived
          </label>
        </div>
        {members.isPending ? (
          <LoadingRows rows={6} />
        ) : members.isError ? (
          <ErrorState message={errorMessage(members.error)} onRetry={() => void members.refetch()} />
        ) : members.data.items.length === 0 ? (
          <EmptyState
            icon={Users}
            title={q || status || planId || archived ? 'No members match' : 'No members yet'}
            description={
              q || status || planId || archived
                ? 'Try a different search or filter.'
                : 'Register your first member to start selling memberships.'
            }
            action={
              !q && !status && !planId && !archived && can('members.write') ? (
                <Button onClick={() => router.push('/members/new')}>Add member</Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <DataTable caption="Members" columns={columns} rows={members.data.items} rowKey={(m) => m.id} />
            <Pagination page={page} pageSize={20} total={members.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}

export default function MembersPage() {
  return (
    <Suspense>
      <MembersPageInner />
    </Suspense>
  );
}
