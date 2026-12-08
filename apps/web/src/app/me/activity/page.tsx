'use client';

import type { PortalSessionDto, TrainingSessionStatus } from '@fitmanager/shared';
import { CalendarCheck, Dumbbell } from 'lucide-react';
import { Badge, Card, CardHeader, EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/api';
import { formatDate, formatDateTimeShort, formatDuration, formatTime, plural, type Tone } from '@/lib/format';
import { useMyTraining, useMyVisits } from '@/lib/portal-queries';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const SESSION_STATUS: Record<TrainingSessionStatus, { label: string; tone: Tone }> = {
  SCHEDULED: { label: 'Booked', tone: 'info' },
  COMPLETED: { label: 'Done', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  NO_SHOW: { label: 'Missed', tone: 'warning' },
};

/** '18:30' → '6:30 pm'. */
function clock(t: string) {
  const [h, m] = t.split(':').map(Number);
  const d = new Date(2000, 0, 1, h, m);
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(d);
}

function Visits() {
  const q = useMyVisits();
  return (
    <Card>
      <CardHeader
        title="Visits"
        description={q.data ? `${plural(q.data.visitsThisMonth, 'visit')} this month · ${plural(q.data.visitsLast30Days, 'visit')} in the last 30 days` : undefined}
      />
      {q.isPending ? (
        <LoadingRows rows={3} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState icon={CalendarCheck} title="No visits yet" description="Your check-ins will show here." />
      ) : (
        <ul className="divide-y divide-line">
          {q.data.items.map((v) => (
            <li key={v.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
              <div>
                <p className="font-medium text-ink">{formatDateTimeShort(v.checkInAt)}</p>
                <p className="text-ink-muted">{v.branchName}</p>
              </div>
              <span className="text-ink-muted">
                {v.checkOutAt ? (
                  <>
                    until {formatTime(v.checkOutAt)}
                    {v.durationMinutes !== null && ` · ${formatDuration(v.durationMinutes)}`}
                  </>
                ) : (
                  <Badge tone="success">In the gym</Badge>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function SessionList({ items, empty }: { items: PortalSessionDto[]; empty: string }) {
  if (!items.length) return <p className="px-5 py-4 text-sm text-ink-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line">
      {items.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
          <div>
            <p className="font-medium text-ink">
              {formatDate(s.date)}
              {s.startTime && ` · ${clock(s.startTime)}`}
            </p>
            <p className="text-ink-muted">
              {s.trainerName} · {s.branchName} · {s.durationMinutes} min
            </p>
          </div>
          <Badge tone={SESSION_STATUS[s.status].tone}>{SESSION_STATUS[s.status].label}</Badge>
        </li>
      ))}
    </ul>
  );
}

function Training() {
  const q = useMyTraining();
  return (
    <Card id="training" className="scroll-mt-20">
      <CardHeader title="Training" />
      {q.isPending ? (
        <LoadingRows rows={3} />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <>
          {q.data.trainer ? (
            <div className="border-b border-line px-5 py-4 text-sm">
              <p className="font-medium text-ink">Your trainer: {q.data.trainer.fullName}</p>
              {q.data.trainer.specializations.length > 0 && (
                <p className="text-ink-muted">{q.data.trainer.specializations.join(', ')}</p>
              )}
              {q.data.trainer.bio && <p className="mt-2 text-ink-muted">{q.data.trainer.bio}</p>}
              {q.data.trainer.shifts.length > 0 && (
                <div className="mt-3">
                  <p className="mb-1 text-xs font-medium tracking-wide text-ink-muted uppercase">At the gym</p>
                  <ul className="space-y-0.5 text-ink">
                    {q.data.trainer.shifts.map((s) => (
                      <li key={s.id}>
                        {WEEKDAYS[s.weekday]} · {clock(s.start)} – {clock(s.end)} · {s.branchName}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <EmptyState icon={Dumbbell} title="No trainer assigned" description="Ask the front desk about personal training." />
          )}
          <p className="px-5 pt-4 text-xs font-medium tracking-wide text-ink-muted uppercase">Upcoming sessions</p>
          <SessionList items={q.data.upcoming} empty="No sessions booked." />
          <p className="border-t border-line px-5 pt-4 text-xs font-medium tracking-wide text-ink-muted uppercase">Recent sessions</p>
          <SessionList items={q.data.recent} empty="No past sessions." />
        </>
      )}
    </Card>
  );
}

export default function ActivityPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Activity</h1>
      <Visits />
      <Training />
    </div>
  );
}
