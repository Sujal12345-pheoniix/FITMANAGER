'use client';

import { ATTENDANCE_VIEWS, formatCalendarDate, type CheckInDto } from '@fitmanager/shared';
import { CalendarCheck, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { hourRange, VisitHeatmap } from '@/components/attendance/heatmap';
import { initialRange, RangePicker, type RangeValue } from '@/components/billing/range-picker';
import { ColumnChart } from '@/components/dashboard/charts';
import { Input, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader, Skeleton } from '@/components/ui/primitives';
import { DataTable, Pagination, type Column } from '@/components/ui/table';
import { errorMessage } from '@/lib/api';
import { formatDateTimeShort, formatDuration, formatTime, plural } from '@/lib/format';
import { useAttendanceStats, useVisits } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { cn } from '@/lib/utils';

const VIEW_LABEL: Record<(typeof ATTENDANCE_VIEWS)[number], string> = {
  all: 'All visits',
  open: 'Still inside',
  overridden: 'Let in by override',
};

function StatTile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-ink tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-ink-muted">{sub}</p>}
    </Card>
  );
}

function shortDay(date: string) {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

function Stats({ from, to, branchId }: { from: string; to: string; branchId?: string }) {
  const stats = useAttendanceStats({ from, to, branchId });
  if (stats.isPending) {
    return (
      <div className="mb-6 space-y-4" role="status" aria-label="Loading attendance">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (stats.isError) {
    return (
      <Card className="mb-6">
        <ErrorState message={errorMessage(stats.error)} onRetry={() => void stats.refetch()} />
      </Card>
    );
  }
  const s = stats.data;
  const peak = s.byHour.reduce((best, v, h) => (v > (s.byHour[best] ?? 0) ? h : best), 0);
  const days = s.daily.length;
  const daily = s.daily.map((d) => ({ key: d.date, label: shortDay(d.date), value: d.visits, display: String(d.visits) }));
  const byHour = s.byHour.map((v, h) => ({ key: String(h), label: hourRange(h).split('–')[0]!, value: v, display: String(v) }));

  return (
    <div className={cn('mb-6 space-y-4', stats.isFetching && 'opacity-70 transition-opacity')}>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatTile label="Visits" value={s.visits} sub={days > 1 ? `${(s.visits / days).toFixed(1)} a day on average` : undefined} />
        <StatTile label="Members who came" value={s.uniqueMembers} sub={s.uniqueMembers ? `${(s.visits / s.uniqueMembers).toFixed(1)} visits each` : undefined} />
        <StatTile
          label="Average visit"
          value={s.averageMinutes === null ? '—' : formatDuration(s.averageMinutes)}
          sub="Visits checked out by staff only"
        />
        <StatTile label="Busiest hour" value={s.visits ? hourRange(peak) : '—'} sub={s.visits ? plural(s.byHour[peak] ?? 0, 'check-in') : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Visits per day" description={`${formatCalendarDate(s.from)} – ${formatCalendarDate(s.to)}`} />
          <div className="px-3 pt-2 pb-4">
            <ColumnChart
              data={daily}
              title="Visits per day"
              valueHeader="Visits"
              periodHeader="Day"
              labelAt="max"
              tickInterval={days > 14 ? Math.ceil(days / 8) - 1 : 0}
            />
          </div>
        </Card>
        <Card>
          <CardHeader title="Check-ins by hour" description="All days in the period, gym time" />
          <div className="px-3 pt-2 pb-4">
            <ColumnChart data={byHour} title="Check-ins by hour of day" valueHeader="Check-ins" periodHeader="Hour" labelAt="max" tickInterval={2} />
          </div>
        </Card>
      </div>
      <Card>
        <CardHeader title="Peak times" description="Check-ins by weekday and hour, gym time" />
        <div className="p-5">
          <VisitHeatmap heatmap={s.heatmap} title="Check-ins by weekday and hour" />
        </div>
      </Card>
    </div>
  );
}

export default function AttendancePage() {
  const { can, session, branchId } = useApp();
  const today = session.tenant!.today;
  const [range, setRange] = useState<RangeValue>(() => initialRange('last7', today));
  const [view, setView] = useState<(typeof ATTENDANCE_VIEWS)[number]>('all');
  const [method, setMethod] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim());
  const branch = branchId === 'all' ? undefined : branchId;
  const allowed = can('attendance.read');
  const visits = useVisits({ from: range.from, to: range.to, branchId: branch, view, method, q, page, pageSize: 25 }, allowed);
  useEffect(() => setPage(1), [range, view, method, q, branchId]);

  if (!allowed) return <NoAccess message="Your role cannot view attendance." />;

  const columns: Column<CheckInDto>[] = [
    {
      key: 'member',
      header: 'Member',
      cell: (v) => (
        <div className="min-w-0">
          {can('members.read') ? (
            <Link href={`/members/${v.member.id}`} className="font-medium text-ink hover:text-brand-700 hover:underline">
              {v.member.fullName}
            </Link>
          ) : (
            <span className="font-medium text-ink">{v.member.fullName}</span>
          )}
          <p className="text-xs text-ink-muted">
            {v.member.memberCode}
            {v.planName && ` · ${v.planName}`}
          </p>
        </div>
      ),
    },
    { key: 'in', header: 'Checked in', cell: (v) => <span className="whitespace-nowrap text-ink">{formatDateTimeShort(v.checkInAt)}</span> },
    {
      key: 'out',
      header: 'Checked out',
      hideBelow: 'sm',
      cell: (v) =>
        v.checkOutAt ? (
          <span className="whitespace-nowrap">
            {formatTime(v.checkOutAt)}
            {v.checkOutSource === 'AUTO' && <span className="ml-1 text-xs text-ink-muted">(auto)</span>}
          </span>
        ) : (
          <Badge tone="info">Inside</Badge>
        ),
    },
    {
      key: 'duration',
      header: 'Stayed',
      hideBelow: 'md',
      className: 'tabular-nums',
      cell: (v) => (v.durationMinutes === null ? '—' : <span className={v.checkOutSource === 'AUTO' ? 'text-ink-muted' : ''}>{formatDuration(v.durationMinutes)}</span>),
    },
    { key: 'branch', header: 'Branch', hideBelow: 'lg', cell: (v) => <span className="text-ink-muted">{v.branch.name}</span> },
    {
      key: 'how',
      header: 'How',
      hideBelow: 'md',
      cell: (v) => (
        <div className="flex flex-wrap items-center gap-1">
          <Badge>{v.method === 'QR' ? 'Card' : 'Desk'}</Badge>
          {v.overrideReason && <Badge tone="warning">Override</Badge>}
        </div>
      ),
    },
    {
      key: 'by',
      header: 'Recorded by',
      hideBelow: 'xl',
      cell: (v) => (
        <div className="max-w-64">
          <p className="text-ink-muted">{v.recordedBy ?? '—'}</p>
          {v.overrideReason && (
            <p className="truncate text-xs text-warn-700" title={`${v.overriddenProblem ?? ''}: ${v.overrideReason}`}>
              {v.overrideReason}
            </p>
          )}
        </div>
      ),
    },
  ];

  const summary = visits.data?.summary;

  return (
    <>
      <PageHeader
        title="Attendance"
        description="Visits and peak times, by check-in time in your gym’s timezone."
        actions={<RangePicker value={range} onChange={setRange} today={today} />}
      />
      <Stats from={range.from} to={range.to} branchId={branch} />
      <Card>
        <CardHeader
          title="Visit log"
          description={summary ? `${plural(summary.visits, 'visit')} · ${plural(summary.uniqueMembers, 'member')}${summary.overridden ? ` · ${summary.overridden} by override` : ''}` : undefined}
        />
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <Select aria-label="Show" className="w-auto" value={view} onChange={(e) => setView(e.target.value as typeof view)}>
            {ATTENDANCE_VIEWS.map((v) => (
              <option key={v} value={v}>
                {VIEW_LABEL[v]}
              </option>
            ))}
          </Select>
          <Select aria-label="Method" className="w-auto" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">Desk and card</option>
            <option value="MANUAL">At the desk</option>
            <option value="QR">Card scan</option>
          </Select>
          <label className="relative min-w-56 flex-1">
            <span className="sr-only">Search</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <Input className="pl-9" placeholder="Member name, phone or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
        {visits.isPending ? (
          <LoadingRows rows={6} />
        ) : visits.isError ? (
          <ErrorState message={errorMessage(visits.error)} onRetry={() => void visits.refetch()} />
        ) : visits.data.items.length === 0 ? (
          <EmptyState icon={CalendarCheck} title="No visits found" description="Check-ins from the desk and card scans appear here." />
        ) : (
          <>
            <DataTable caption="Visit log" columns={columns} rows={visits.data.items} rowKey={(v) => v.id} />
            <Pagination page={page} pageSize={25} total={visits.data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </>
  );
}
