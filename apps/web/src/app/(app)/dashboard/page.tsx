'use client';

import { compareMoney, sumMoney, type DashboardDto, type MemberListItemDto, type PaymentDto, type SubscriptionDto } from '@fitmanager/shared';
import { ArrowRight, Layers, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { initialRange, RangePicker, type RangeValue } from '@/components/billing/range-picker';
import { Countdown, MemberStatusBadge, PaymentStatusBadge } from '@/components/billing/status';
import { ColumnChart, RankedBars } from '@/components/dashboard/charts';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, ErrorState, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { useDashboard } from '@/lib/billing-queries';
import { formatDate, formatDateTimeShort, formatMonth, money, PAYMENT_METHOD_LABEL } from '@/lib/format';
import { homeFor } from '@/lib/nav';
import { useApp } from '@/lib/session';
import { cn } from '@/lib/utils';

function formatLongDate(date: string) {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

function Tile({ label, value, sub, href, tone }: { label: string; value: ReactNode; sub?: ReactNode; href?: string; tone?: 'warn' | 'danger' }) {
  const body = (
    <>
      <p className="text-sm text-ink-muted">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold tracking-tight', tone === 'warn' && 'text-warn-700', tone === 'danger' && 'text-danger-700')}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-xs text-ink-muted">{sub}</p>}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-[var(--radius-card)] border border-line bg-surface p-4 shadow-[var(--shadow-card)] transition-colors hover:border-line-strong">
      {body}
    </Link>
  ) : (
    <Card className="p-4">{body}</Card>
  );
}

function ListCard({ title, href, empty, children, count }: { title: string; href?: string; empty: string; children: ReactNode[]; count?: number }) {
  return (
    <Card>
      <CardHeader
        title={title}
        description={count !== undefined ? `${count}` : undefined}
        actions={
          href && (
            <Link href={href} className="inline-flex items-center gap-1 text-sm text-brand-700 hover:underline">
              View all <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          )
        }
      />
      {children.length === 0 ? <p className="px-5 py-6 text-sm text-ink-muted">{empty}</p> : <ul className="divide-y divide-line">{children}</ul>}
    </Card>
  );
}

function SubRow({ s, right }: { s: SubscriptionDto; right: ReactNode }) {
  return (
    <li>
      <Link href={`/members/${s.memberId}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-canvas/60">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{s.memberName}</span>
          <span className="block truncate text-xs text-ink-muted">
            {s.planName} · {s.memberPhone}
          </span>
        </span>
        <span className="shrink-0 text-right text-sm">{right}</span>
      </Link>
    </li>
  );
}

function PaymentRow({ p, currency }: { p: PaymentDto; currency: string }) {
  return (
    <li>
      <Link href={`/payments/${p.id}/receipt`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-canvas/60">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{p.memberName}</span>
          <span className="block truncate text-xs text-ink-muted">
            {p.receiptNo} · {PAYMENT_METHOD_LABEL[p.method] ?? p.method} · {formatDateTimeShort(p.paidAt)}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className={cn('text-sm font-medium tabular-nums', p.status === 'REVERSED' ? 'text-ink-muted line-through' : 'text-ink')}>
            {money(p.amount, currency)}
          </span>
          {p.status !== 'COMPLETED' && <PaymentStatusBadge status={p.status} />}
        </span>
      </Link>
    </li>
  );
}

function MemberRow({ m }: { m: MemberListItemDto }) {
  return (
    <li>
      <Link href={`/members/${m.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-canvas/60">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-ink">{m.fullName}</span>
          <span className="block truncate text-xs text-ink-muted">
            {m.memberCode} · joined {formatDate(m.joinedOn)}
          </span>
        </span>
        <MemberStatusBadge status={m.status} />
      </Link>
    </li>
  );
}

function GettingStarted({ canPlans, canMembers }: { canPlans: boolean; canMembers: boolean }) {
  return (
    <Card className="mb-6">
      <CardHeader title="Get started" description="Your dashboard fills in as you register members and take payments." />
      <div className="flex flex-wrap gap-2 p-5">
        {canPlans && (
          <Button variant="secondary" asChild>
            <Link href="/plans">
              <Layers /> Set up plans
            </Link>
          </Button>
        )}
        {canMembers && (
          <Button asChild>
            <Link href="/members/new">
              <UserPlus /> Add your first member
            </Link>
          </Button>
        )}
      </div>
    </Card>
  );
}

function Body({ d, currency }: { d: DashboardDto; currency: string }) {
  const { can } = useApp();
  const k = d.kpis;
  const collections = d.collectionsByMonth.map((c) => ({
    key: c.month,
    label: formatMonth(c.month),
    value: Number(c.amount),
    display: money(c.amount, currency),
  }));
  const registrations = d.registrationsByMonth.map((r) => ({
    key: r.month,
    label: formatMonth(r.month),
    value: r.count,
    display: String(r.count),
  }));
  const rangeLabel = d.range.from === d.range.to ? formatDate(d.range.from) : `${formatDate(d.range.from)} – ${formatDate(d.range.to)}`;

  return (
    <>
      {k.totalMembers === 0 && <GettingStarted canPlans={can('plans.manage')} canMembers={can('members.write')} />}

      <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,2fr)]">
        {d.canViewFinance ? (
          <Card className="flex flex-col justify-between p-5">
            <div>
              <p className="text-sm text-ink-muted">Collected · {rangeLabel}</p>
              <p className="mt-2 text-5xl font-semibold tracking-tight text-ink">{money(k.collected, currency)}</p>
              <p className="mt-1 text-sm text-ink-muted">Net of refunds, by payment date</p>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-line pt-4">
              <span className="text-sm text-ink-muted">Unpaid balances, incl. upcoming</span>
              <Link href="/subscriptions?filter=pending_payment" className="text-lg font-semibold text-warn-700 hover:underline">
                {money(k.outstanding, currency)}
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="p-5">
            <p className="text-sm text-ink-muted">Active members</p>
            <p className="mt-2 text-5xl font-semibold tracking-tight text-ink">{k.activeMembers}</p>
            <p className="mt-1 text-sm text-ink-muted">of {k.totalMembers} registered</p>
          </Card>
        )}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {d.canViewFinance && <Tile label="Active members" value={k.activeMembers} sub={`of ${k.totalMembers} registered`} href="/subscriptions?filter=active" />}
          <Tile label="Expiring in 7 days" value={k.expiringIn7} tone={k.expiringIn7 ? 'warn' : undefined} href="/subscriptions?filter=expiring_7" />
          <Tile label="Expiring in 30 days" value={k.expiringIn30} href="/subscriptions?filter=expiring_30" />
          <Tile label="Expired, not renewed" value={k.expiredMembers} tone={k.expiredMembers ? 'danger' : undefined} href="/subscriptions?filter=expired" />
          <Tile label="New members" value={k.newMembers} sub={rangeLabel} />
          <Tile
            label="Renewal rate"
            value={k.renewalRate === null ? '—' : `${k.renewalRate}%`}
            sub={k.renewalsDue ? `${k.renewalsDone} of ${k.renewalsDue} ended in range renewed` : 'No memberships ended in range'}
          />
          {!d.canViewFinance && <Tile label="Total members" value={k.totalMembers} />}
        </div>
      </div>

      {(k.checkInsToday !== null || k.expenses !== null) && (
        <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {k.checkInsToday !== null && <Tile label="Check-ins today" value={k.checkInsToday} href={can('attendance.read') ? '/attendance' : undefined} />}
          {k.presentNow !== null && (
            <Tile label="Inside now" value={k.presentNow} sub="Visits not yet checked out" href={can('attendance.mark') ? '/check-in' : '/attendance'} />
          )}
          {k.expenses !== null && <Tile label="Expenses" value={money(k.expenses, currency)} sub={rangeLabel} href="/expenses" />}
          {k.expenses !== null && k.collected !== null && (
            <Tile
              label="Collected − expenses"
              value={money(sumMoney([k.collected, `-${k.expenses}`]), currency)}
              sub="Cash in minus cash out, this range"
              tone={compareMoney(k.collected, k.expenses) < 0 ? 'danger' : undefined}
            />
          )}
        </div>
      )}

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        {d.canViewFinance && (
          <Card>
            <CardHeader title="Monthly collections" description="Last 6 months, net of refunds" />
            <div className="px-3 pt-2 pb-4">
              <ColumnChart data={collections} title="Monthly collections" valueHeader="Collected" />
            </div>
          </Card>
        )}
        <Card>
          <CardHeader title="New registrations" description="Members registered per month" />
          <div className="px-3 pt-2 pb-4">
            <ColumnChart data={registrations} title="New registrations per month" valueHeader="Members" />
          </div>
        </Card>
        <Card>
          <CardHeader title="Members by plan" description="Memberships running today" />
          <div className="p-5">
            {d.planDistribution.length === 0 ? (
              <p className="text-sm text-ink-muted">No running memberships yet.</p>
            ) : (
              <RankedBars data={d.planDistribution.map((p) => ({ label: p.planName, value: p.count }))} title="Members by plan" unit="members" />
            )}
          </div>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ListCard title="Expiring today" href="/subscriptions?filter=expiring_today" empty="No memberships end today.">
          {d.expiringToday.map((s) => (
            <SubRow key={s.id} s={s} right={<Countdown days={s.daysLeft} />} />
          ))}
        </ListCard>
        <ListCard title="Upcoming renewals" href="/subscriptions?filter=expiring_30" empty="Nothing due for renewal in the next 30 days.">
          {d.upcomingRenewals.map((s) => (
            <SubRow
              key={s.id}
              s={s}
              right={
                <>
                  <span className="block text-ink">{formatDate(s.effectiveEndDate)}</span>
                  <Countdown days={s.daysLeft} className="text-xs" />
                </>
              }
            />
          ))}
        </ListCard>
        {can('payments.read') && (
          <ListCard title="Overdue balances" href="/subscriptions?filter=pending_payment" empty="No one owes money.">
            {d.overdue.map((s) => (
              <SubRow key={s.id} s={s} right={<span className="font-medium text-warn-700 tabular-nums">{money(s.amountDue, currency)}</span>} />
            ))}
          </ListCard>
        )}
        {can('payments.read') && (
          <ListCard title="Recent payments" href="/payments" empty="No payments recorded yet.">
            {d.recentPayments.map((p) => (
              <PaymentRow key={p.id} p={p} currency={currency} />
            ))}
          </ListCard>
        )}
        <ListCard title="Recent registrations" href="/members" empty="No members registered yet.">
          {d.recentMembers.map((m) => (
            <MemberRow key={m.id} m={m} />
          ))}
        </ListCard>
      </div>
    </>
  );
}

export default function DashboardPage() {
  const { can, session, branchId } = useApp();
  const router = useRouter();
  const today = session.tenant!.today;
  const [range, setRange] = useState<RangeValue>(() => initialRange('this_month', today));
  const allowed = can('dashboard.view');
  const dashboard = useDashboard({ from: range.from, to: range.to, branchId: branchId === 'all' ? undefined : branchId }, allowed);
  const currency = session.tenant?.currency ?? 'INR';

  // Roles without the dashboard (e.g. trainers) land on their first available page.
  useEffect(() => {
    if (!allowed) router.replace(homeFor(session.permissions));
  }, [allowed, router, session.permissions]);
  if (!allowed) return null;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Dashboard</h1>
          <p className="mt-1 text-sm text-ink-muted">
            {session.tenant?.name} · {formatLongDate(today)}
          </p>
        </div>
        <RangePicker value={range} onChange={setRange} today={today} />
      </div>
      {dashboard.isPending ? (
        <div className="space-y-4" role="status" aria-label="Loading dashboard">
          <div className="grid gap-4 lg:grid-cols-3">
            <Skeleton className="h-44" />
            <Skeleton className="h-44 lg:col-span-2" />
          </div>
          <Skeleton className="h-72" />
        </div>
      ) : dashboard.isError ? (
        <Card>
          <ErrorState message={errorMessage(dashboard.error)} onRetry={() => void dashboard.refetch()} />
        </Card>
      ) : (
        <div className={cn(dashboard.isFetching && 'opacity-70 transition-opacity')}>
          <Body d={dashboard.data} currency={currency} />
        </div>
      )}
    </>
  );
}
