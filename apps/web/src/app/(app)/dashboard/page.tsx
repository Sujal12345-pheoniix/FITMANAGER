'use client';

import { CheckCircle2, Circle, Building2, Users, CalendarDays, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { Card, CardHeader, ErrorState, PageHeader, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { useBranches, useStaff } from '@/lib/queries';
import { useApp } from '@/lib/session';
import { cn } from '@/lib/utils';

function formatToday(iso: string) {
  // `today` is already the gym-local calendar date; format it without shifting timezones.
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

function Stat({ icon: Icon, label, value, loading }: { icon: typeof Users; label: string; value?: string | number; loading: boolean }) {
  return (
    <Card className="flex items-center gap-4 p-5">
      <span className="grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-700">
        <Icon className="size-5" aria-hidden />
      </span>
      <div>
        <p className="text-sm text-ink-muted">{label}</p>
        {loading ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="text-2xl font-semibold tabular-nums">{value}</p>}
      </div>
    </Card>
  );
}

export default function DashboardPage() {
  const { session, can } = useApp();
  const branches = useBranches();
  const staff = useStaff(can('staff.read'));
  const tenant = session.tenant!;
  const firstName = session.user.name.split(' ')[0];

  const activeStaff = staff.data?.filter((s) => s.status === 'ACTIVE').length;
  const invitedStaff = staff.data?.filter((s) => s.status === 'INVITED').length ?? 0;

  const steps = [
    {
      done: (branches.data?.length ?? 0) > 0,
      label: 'Set up your branches',
      href: '/settings/branches',
      show: can('branches.manage'),
    },
    {
      done: (staff.data?.length ?? 0) > 1,
      label: 'Invite your team',
      href: '/settings/team',
      show: can('staff.manage'),
    },
    {
      done: !!tenant.contactPhone,
      label: 'Add your gym’s contact details',
      href: '/settings/gym',
      show: can('settings.manage'),
    },
  ].filter((s) => s.show);

  return (
    <>
      <PageHeader title={`Hello, ${firstName}`} description={`${tenant.name} · ${formatToday(tenant.today)}`} />

      {branches.isError ? (
        <Card>
          <ErrorState message={errorMessage(branches.error)} onRetry={() => void branches.refetch()} />
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Stat icon={Building2} label="Active branches" value={branches.data?.length} loading={branches.isPending} />
          {can('staff.read') && (
            <Stat
              icon={Users}
              label="Active team members"
              value={activeStaff}
              loading={staff.isPending}
            />
          )}
          <Stat icon={CalendarDays} label="Gym timezone" value={tenant.timezone} loading={false} />
        </div>
      )}

      {steps.length > 0 && (
        <Card className="mt-6">
          <CardHeader
            title="Get your gym ready"
            description="Member management, memberships and payments arrive in the next release."
          />
          <ul className="divide-y divide-line">
            {steps.map((s) => (
              <li key={s.href}>
                <Link href={s.href} className="flex items-center gap-3 px-5 py-3.5 transition-colors hover:bg-canvas/60">
                  {s.done ? (
                    <CheckCircle2 className="size-5 text-brand-600" aria-label="Done" />
                  ) : (
                    <Circle className="size-5 text-line-strong" aria-label="Not done" />
                  )}
                  <span className={cn('flex-1 text-sm font-medium', s.done && 'text-ink-muted')}>{s.label}</span>
                  {s.href === '/settings/team' && invitedStaff > 0 && (
                    <span className="text-xs text-ink-muted">{invitedStaff} pending</span>
                  )}
                  <ArrowRight className="size-4 text-ink-faint" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
