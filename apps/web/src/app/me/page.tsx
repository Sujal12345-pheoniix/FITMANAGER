'use client';

import type { MemberHomeDto, PortalMembershipDto } from '@fitmanager/shared';
import { Activity, CalendarClock, CheckCircle2, ChevronRight, Clock, Dumbbell, LifeBuoy, QrCode, RotateCcw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { SubscriptionStatusBadge } from '@/components/billing/status';
import { Button } from '@/components/ui/button';
import { Badge, Card, ErrorState, Skeleton } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { formatDate, formatDateTimeShort, formatTime, money, plural } from '@/lib/format';
import { useMemberHome } from '@/lib/portal-queries';
import { cn } from '@/lib/utils';

function MembershipCard({ home }: { home: MemberHomeDto }) {
  const m = home.current;
  const c = home.gym.currency;
  if (!m) {
    return (
      <Card className="p-5">
        <p className="text-sm font-medium text-ink-muted">Membership</p>
        <p className="mt-1 text-xl font-semibold text-ink">No active membership</p>
        <p className="mt-1 text-sm text-ink-muted">
          {home.lastEnded
            ? `Your ${home.lastEnded.planName} ended on ${formatDate(home.lastEnded.effectiveEndDate)}.`
            : 'You don’t have a membership yet.'}
          {home.upcoming[0] && ` Your next one starts on ${formatDate(home.upcoming[0].startDate)}.`}
        </p>
        {!home.openRenewalRequest && !home.upcoming[0] && (
          <Button asChild className="mt-4 w-full sm:w-auto">
            <Link href="/me/renew">
              <RotateCcw /> Renew membership
            </Link>
          </Button>
        )}
      </Card>
    );
  }
  return (
    <Card className="overflow-hidden">
      <div className="bg-graphite-900 px-5 py-5 text-white">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-graphite-300">Current membership</p>
            <p className="mt-0.5 truncate text-xl font-semibold">{m.planName}</p>
          </div>
          <SubscriptionStatusBadge status={m.status} />
        </div>
        <div className="mt-5 flex items-end justify-between gap-3">
          <div>
            <p className="text-4xl font-semibold tracking-tight tabular-nums">{Math.max(m.daysLeft, 0)}</p>
            <p className="text-sm text-graphite-300">{m.daysLeft === 1 ? 'day left' : 'days left'}</p>
          </div>
          <div className="text-right text-sm text-graphite-300">
            <p>
              {formatDate(m.startDate)} – {formatDate(m.effectiveEndDate)}
            </p>
            <p>{m.branchName}</p>
          </div>
        </div>
      </div>
      <div className="space-y-2 px-5 py-4 text-sm empty:hidden">
        {m.status === 'FROZEN' && m.frozenUntil && (
          <p className="text-info-700">Frozen until {formatDate(m.frozenUntil)}. Your end date has moved to match.</p>
        )}
        {m.amountDue !== '0.00' && (
          <p className="font-medium text-warn-700">{money(m.amountDue, c)} still to pay on this membership. Please pay at the front desk.</p>
        )}
      </div>
    </Card>
  );
}

function EntryStatus({ home }: { home: MemberHomeDto }) {
  if (home.openVisit) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
        <p className="text-sm text-brand-800">
          You’re checked in at <b>{home.openVisit.branchName}</b> since {formatTime(home.openVisit.checkInAt)}.
        </p>
      </div>
    );
  }
  const ok = home.canEnter.eligible;
  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-xl border px-4 py-3',
        ok ? 'border-line bg-surface' : 'border-danger-600/25 bg-danger-50',
      )}
    >
      {ok ? (
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
      ) : (
        <XCircle className="mt-0.5 size-5 shrink-0 text-danger-600" aria-hidden />
      )}
      <div className="text-sm">
        <p className={cn('font-medium', ok ? 'text-ink' : 'text-danger-700')}>
          {ok ? `You can check in at ${home.member.homeBranchName} today` : 'You can’t check in right now'}
        </p>
        {!ok && <p className="text-danger-700">{home.canEnter.message}</p>}
      </div>
    </div>
  );
}

function Upcoming({ items, currency }: { items: PortalMembershipDto[]; currency: string }) {
  if (!items.length) return null;
  return (
    <Card className="p-5">
      <p className="mb-2 text-sm font-medium text-ink-muted">Booked ahead</p>
      <ul className="divide-y divide-line">
        {items.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="font-medium text-ink">{s.planName}</span>
            <span className="text-ink-muted">
              from {formatDate(s.startDate)}
              {s.amountDue !== '0.00' && <span className="text-warn-700"> · {money(s.amountDue, currency)} due</span>}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Tile({ href, icon: Icon, title, text }: { href: string; icon: typeof QrCode; title: string; text: string }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:border-line-strong">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-subtle text-ink-muted group-hover:text-ink">
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-ink">{title}</span>
        <span className="block truncate text-sm text-ink-muted">{text}</span>
      </span>
      <ChevronRight className="size-4 text-ink-faint" aria-hidden />
    </Link>
  );
}

export default function MemberHomePage() {
  const home = useMemberHome();

  if (home.isPending) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  if (home.isError) {
    return (
      <Card>
        <ErrorState message={errorMessage(home.error)} onRetry={() => void home.refetch()} />
      </Card>
    );
  }
  const h = home.data;
  const req = h.openRenewalRequest;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Hi {h.member.firstName}</h1>
        <p className="text-sm text-ink-muted tabular-nums">
          Member {h.member.memberCode} · {h.member.homeBranchName}
        </p>
      </div>

      <MembershipCard home={h} />
      <EntryStatus home={h} />

      <Button asChild size="lg" className="w-full">
        <Link href="/me/card">
          <QrCode /> Show my check-in code
        </Link>
      </Button>

      {/* The current membership's own balance is shown on its card; this covers the rest. */}
      {h.balanceDue !== '0.00' && h.balanceDue !== (h.current?.amountDue ?? '0.00') && (
        <p className="rounded-xl border border-warn-600/25 bg-warn-50 px-4 py-3 text-sm text-warn-700">
          You have {money(h.balanceDue, h.gym.currency)} to pay in total. Please pay at the front desk.
        </p>
      )}

      {req && (
        <Card className="flex items-start gap-3 p-4">
          <Clock className="mt-0.5 size-5 shrink-0 text-info-700" aria-hidden />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-ink">Renewal requested: {req.plan.name}</p>
            <p className="text-ink-muted">Sent {formatDateTimeShort(req.createdAt)}. The front desk will confirm it and take payment.</p>
          </div>
          <Badge tone="info">Waiting</Badge>
        </Card>
      )}

      <Upcoming items={h.upcoming} currency={h.gym.currency} />

      <div className="grid gap-3 sm:grid-cols-2">
        <Tile
          href="/me/activity"
          icon={Activity}
          title={plural(h.visitsThisMonth, 'visit') + ' this month'}
          text={h.lastVisitAt ? `Last visit ${formatDateTimeShort(h.lastVisitAt)}` : 'No visits yet'}
        />
        <Tile
          href="/me/activity#training"
          icon={Dumbbell}
          title={h.trainer ? h.trainer.fullName : 'Training'}
          text={h.trainer ? h.trainer.specializations.join(', ') || 'Your trainer' : 'No trainer assigned'}
        />
        {!req && (
          <Tile href="/me/renew" icon={CalendarClock} title="Renew membership" text="Ask the desk to renew" />
        )}
        <Tile href="/me/support" icon={LifeBuoy} title="Need help?" text="Message the gym" />
      </div>

      {(h.gym.phone || h.gym.email) && (
        <p className="pt-2 text-center text-sm text-ink-muted">
          {h.gym.name}
          {h.gym.phone && (
            <>
              {' · '}
              <a href={`tel:${h.gym.phone}`} className="text-brand-700 hover:underline">
                {h.gym.phone}
              </a>
            </>
          )}
          {h.gym.email && (
            <>
              {' · '}
              <a href={`mailto:${h.gym.email}`} className="text-brand-700 hover:underline">
                {h.gym.email}
              </a>
            </>
          )}
        </p>
      )}
    </div>
  );
}
