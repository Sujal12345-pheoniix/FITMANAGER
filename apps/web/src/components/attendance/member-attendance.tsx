'use client';

import type { CheckInMemberDto, CheckInDto, EligibilityDto, MemberDetailDto } from '@fitmanager/shared';
import { CalendarCheck, CheckCircle2, Dumbbell } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useCheckIn } from '@/components/attendance/common';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage, qs } from '@/lib/api';
import { formatDateTimeShort, formatDuration, formatTime } from '@/lib/format';
import { useMemberAttendance, useMemberTrainers } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium tracking-wide text-ink-muted uppercase">{label}</dt>
      <dd className="mt-1 text-[15px] font-medium text-ink tabular-nums">{value}</dd>
    </div>
  );
}

export function MemberAttendanceTab({ memberId }: { memberId: string }) {
  const att = useMemberAttendance(memberId);
  if (att.isPending) return <LoadingRows />;
  if (att.isError) return <ErrorState message={errorMessage(att.error)} onRetry={() => void att.refetch()} />;
  const a = att.data;
  const columns: Column<CheckInDto>[] = [
    { key: 'in', header: 'Checked in', cell: (v) => formatDateTimeShort(v.checkInAt) },
    {
      key: 'out',
      header: 'Left',
      cell: (v) =>
        v.checkOutAt ? (
          <span>
            {formatTime(v.checkOutAt)}
            {v.checkOutSource === 'AUTO' && <span className="ml-1 text-xs text-ink-muted">(auto)</span>}
          </span>
        ) : (
          <Badge tone="info">Inside</Badge>
        ),
    },
    { key: 'dur', header: 'Stayed', hideBelow: 'sm', cell: (v) => (v.durationMinutes === null ? '—' : formatDuration(v.durationMinutes)) },
    { key: 'branch', header: 'Branch', hideBelow: 'md', cell: (v) => <span className="text-ink-muted">{v.branch.name}</span> },
    {
      key: 'how',
      header: 'How',
      hideBelow: 'md',
      cell: (v) => (
        <span className="flex flex-wrap gap-1">
          <Badge>{v.method === 'QR' ? 'Card' : 'Desk'}</Badge>
          {v.overrideReason && <Badge tone="warning">Override</Badge>}
        </span>
      ),
    },
  ];
  return (
    <>
      <dl className="grid grid-cols-3 gap-5 border-b border-line p-5">
        <Fact label="This month" value={a.visitsThisMonth} />
        <Fact label="Last 30 days" value={a.visitsLast30Days} />
        <Fact label="Last visit" value={a.lastVisitAt ? formatDateTimeShort(a.lastVisitAt) : 'Never'} />
      </dl>
      {a.items.length === 0 ? (
        <EmptyState icon={CalendarCheck} title="No visits yet" />
      ) : (
        <DataTable caption="Recent visits" columns={columns} rows={a.items} rowKey={(v) => v.id} />
      )}
    </>
  );
}

/** The branch to check this member in at from their profile: the selected branch, else their home branch. */
function profileDeskBranch(branchId: string, member: MemberDetailDto, branches: { id: string }[]): string | null {
  if (branchId !== 'all') return branchId;
  if (branches.some((b) => b.id === member.homeBranchId)) return member.homeBranchId;
  return branches[0]?.id ?? null;
}

export function MemberCheckInButton({ member }: { member: MemberDetailDto }) {
  const { session, branchId } = useApp();
  const desk = profileDeskBranch(branchId, member, session.branches);
  const checkIn = useCheckIn(desk);
  const [checking, setChecking] = useState(false);
  if (!desk) return null;
  const deskName = session.branches.find((b) => b.id === desk)?.name ?? 'this branch';
  return (
    <>
      <Button
        variant="secondary"
        loading={checking || checkIn.busyId === member.id}
        onClick={async () => {
          setChecking(true);
          try {
            const r = await api.get<{ member: CheckInMemberDto; eligibility: EligibilityDto }>(
              `/attendance/eligibility${qs({ branchId: desk, memberId: member.id })}`,
            );
            if (r.eligibility.openVisit) {
              toast.info(`${member.fullName} is already inside (${r.eligibility.openVisit.branchName}, since ${formatTime(r.eligibility.openVisit.checkInAt)})`);
              return;
            }
            await checkIn.start(r);
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setChecking(false);
          }
        }}
        title={`Check in at ${deskName}`}
      >
        <CheckCircle2 /> Check in
      </Button>
      {checkIn.overrideDialog}
    </>
  );
}

/** "Trainer: Name" under the member's name, when they have one. */
export function MemberTrainerLine({ memberId }: { memberId: string }) {
  const trainers = useMemberTrainers(memberId);
  const current = trainers.data?.find((a) => a.endDate === null);
  if (!current) return null;
  return (
    <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-ink-muted">
      <Dumbbell className="size-4" aria-hidden /> Trainer:{' '}
      <Link href={`/trainers/${current.trainerId}`} className="text-brand-700 hover:underline">
        {current.trainerName}
      </Link>
    </p>
  );
}
