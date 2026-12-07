'use client';

import { parseCardToken, type CheckInCandidateDto, type CheckInDto, type CheckInMemberDto, type CheckInResultDto, type EligibilityDto } from '@fitmanager/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, LogOut, QrCode, ScanLine, Search, ShieldAlert, UserRound, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EligibilityBadge, EligibilityLine, useCheckIn } from '@/components/attendance/common';
import { QrScanner } from '@/components/attendance/qr-scanner';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { api, errorMessage, qs } from '@/lib/api';
import { formatDuration, formatTime, minutesSince, money } from '@/lib/format';
import { invalidateAttendance, usePresentNow } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';
import { useDebounced } from '@/lib/use-debounced';
import { cn } from '@/lib/utils';

/** Re-renders every minute so "inside for" durations stay current. */
function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

/** The branch this desk checks people into: the app's branch, or one picked here when "All branches" is selected. */
function useDeskBranch() {
  const { session, branchId } = useApp();
  const key = `fm:desk-branch:${session.user.id}`;
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    const saved = window.localStorage.getItem(key);
    setPicked(saved && session.branches.some((b) => b.id === saved) ? saved : (session.branches[0]?.id ?? null));
  }, [key, session.branches]);
  const fixed = branchId !== 'all' ? branchId : null;
  return {
    deskBranchId: fixed ?? picked,
    needsPicker: !fixed && session.branches.length > 1,
    setPicked: (id: string) => {
      setPicked(id);
      window.localStorage.setItem(key, id);
    },
  };
}

function useCheckOut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (visitId: string) => api.post<CheckInDto>(`/attendance/check-ins/${visitId}/check-out`),
    onSuccess: async (v) => {
      await invalidateAttendance(qc);
      toast.success(`${v.member.fullName} checked out`, { description: `Inside for ${formatDuration(v.durationMinutes ?? 0)}` });
    },
    onError: async (err) => {
      await invalidateAttendance(qc);
      toast.error(errorMessage(err));
    },
  });
}

function MemberName({ m }: { m: CheckInMemberDto }) {
  const { can } = useApp();
  return can('members.read') ? (
    <Link href={`/members/${m.id}`} className="font-medium text-ink hover:text-brand-700 hover:underline">
      {m.fullName}
    </Link>
  ) : (
    <span className="font-medium text-ink">{m.fullName}</span>
  );
}

function MemberRowActions({
  member,
  eligibility,
  cardToken,
  checkIn,
  checkOut,
  autoFocus,
}: {
  member: CheckInMemberDto;
  eligibility: EligibilityDto;
  cardToken?: string;
  checkIn: ReturnType<typeof useCheckIn>;
  checkOut: ReturnType<typeof useCheckOut>;
  autoFocus?: boolean;
}) {
  const { can } = useApp();
  if (eligibility.openVisit) {
    const id = eligibility.openVisit.id;
    return (
      <Button variant="secondary" size="sm" loading={checkOut.isPending && checkOut.variables === id} onClick={() => checkOut.mutate(id)}>
        <LogOut /> Check out
      </Button>
    );
  }
  if (eligibility.eligible) {
    return (
      <Button size="sm" autoFocus={autoFocus} loading={checkIn.busyId === member.id} onClick={() => void checkIn.start({ member, eligibility, cardToken })}>
        <CheckCircle2 /> Check in
      </Button>
    );
  }
  return can('attendance.override') ? (
    <Button variant="secondary" size="sm" autoFocus={autoFocus} loading={checkIn.busyId === member.id} onClick={() => void checkIn.start({ member, eligibility, cardToken })}>
      <ShieldAlert /> Let in…
    </Button>
  ) : (
    <span className="text-xs text-ink-muted">Ask a manager</span>
  );
}

function CandidateRow({
  c,
  currency,
  checkIn,
  checkOut,
}: {
  c: CheckInCandidateDto;
  currency: string;
  checkIn: ReturnType<typeof useCheckIn>;
  checkOut: ReturnType<typeof useCheckOut>;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <MemberName m={c} />
          <EligibilityBadge e={c.eligibility} />
        </div>
        <p className="text-xs text-ink-muted tabular-nums">
          {c.memberCode} · phone ••{c.phoneLast4} · {c.homeBranchName}
        </p>
        <EligibilityLine e={c.eligibility} currency={currency} className="mt-0.5" />
      </div>
      <MemberRowActions member={c} eligibility={c.eligibility} checkIn={checkIn} checkOut={checkOut} />
    </li>
  );
}

/** What a scanned card resolved to: the member's name and whether they may enter. */
interface ScanResult {
  token: string;
  member: CheckInMemberDto;
  eligibility: EligibilityDto;
}

function SearchPanel({
  branchId,
  currency,
  checkIn,
  checkOut,
  onCard,
}: {
  branchId: string;
  currency: string;
  checkIn: ReturnType<typeof useCheckIn>;
  checkOut: ReturnType<typeof useCheckOut>;
  onCard: (token: string) => void;
}) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 250);
  const isCard = !!parseCardToken(q);
  const search = useQuery({
    queryKey: ['desk-search', branchId, q],
    queryFn: () => api.get<{ items: CheckInCandidateDto[] }>(`/attendance/search${qs({ q, branchId })}`).then((r) => r.items),
    enabled: q.length >= 2 && !isCard,
  });

  return (
    <>
      <form
        className="border-b border-line px-5 py-4"
        onSubmit={(e) => {
          e.preventDefault();
          // A handheld scanner types the card's text and presses Enter.
          if (parseCardToken(text)) {
            onCard(text.trim());
            setText('');
          }
        }}
      >
        <label className="relative block">
          <span className="sr-only">Search members</span>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-ink-muted" aria-hidden />
          <Input
            className="h-12 pl-11 text-base"
            placeholder="Name, phone or member ID"
            value={text}
            onChange={(e) => setText(e.target.value)}
            autoFocus
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <p className="mt-2 text-xs text-ink-muted">A USB card scanner works here too: scan into this box.</p>
      </form>
      {q.length < 2 || isCard ? (
        <EmptyState icon={Search} title="Find a member" description="Type at least 2 letters of a name, part of a phone number or the member ID." />
      ) : search.isPending ? (
        <LoadingRows rows={3} />
      ) : search.isError ? (
        <ErrorState message={errorMessage(search.error)} onRetry={() => void search.refetch()} />
      ) : search.data.length === 0 ? (
        <EmptyState icon={UserRound} title="No member found" description="Check the spelling, or search by phone number." />
      ) : (
        <ul className="divide-y divide-line" aria-label="Matching members">
          {search.data.map((c) => (
            <CandidateRow key={c.id} c={c} currency={currency} checkIn={checkIn} checkOut={checkOut} />
          ))}
        </ul>
      )}
    </>
  );
}

function ScanPanel({
  result,
  lookingUp,
  onCard,
  onNext,
  currency,
  checkIn,
  checkOut,
}: {
  result: ScanResult | null;
  lookingUp: boolean;
  onCard: (token: string) => void;
  onNext: () => void;
  currency: string;
  checkIn: ReturnType<typeof useCheckIn>;
  checkOut: ReturnType<typeof useCheckOut>;
}) {
  return (
    <div className="grid gap-5 p-5 md:grid-cols-2">
      <QrScanner onCard={onCard} paused={!!result || lookingUp} />
      <div className="flex flex-col justify-center">
        {lookingUp ? (
          <LoadingRows rows={2} />
        ) : result ? (
          <div className="rounded-xl border border-line p-4">
            <p className="text-xs font-medium tracking-wide text-ink-muted uppercase">Card holder</p>
            <p className="mt-1 text-xl font-semibold text-ink">{result.member.fullName}</p>
            <p className="text-sm text-ink-muted tabular-nums">
              {result.member.memberCode} · phone ••{result.member.phoneLast4}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <EligibilityBadge e={result.eligibility} />
            </div>
            <EligibilityLine e={result.eligibility} currency={currency} className="mt-2" />
            <p className="mt-3 text-xs text-ink-muted">Check the name matches the person at the desk before letting them in.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <MemberRowActions
                member={result.member}
                eligibility={result.eligibility}
                cardToken={result.token}
                checkIn={checkIn}
                checkOut={checkOut}
                autoFocus
              />
              <Button variant="ghost" size="sm" onClick={onNext}>
                Scan next
              </Button>
            </div>
          </div>
        ) : (
          <EmptyState icon={QrCode} title="Scan a member card" description="The member’s name appears here so you can check it’s them." />
        )}
      </div>
    </div>
  );
}

function PresentList({ branchId, showBranch }: { branchId: string; showBranch: boolean }) {
  const present = usePresentNow(branchId);
  const checkOut = useCheckOut();
  const now = useNow();
  return (
    <Card>
      <CardHeader
        title="Inside now"
        description={
          present.data
            ? `${present.data.items.length} ${present.data.items.length === 1 ? 'member' : 'members'} · open visits close after ${present.data.autoCheckoutHours} h`
            : undefined
        }
      />
      {present.isPending ? (
        <LoadingRows rows={3} />
      ) : present.isError ? (
        <ErrorState message={errorMessage(present.error)} onRetry={() => void present.refetch()} />
      ) : present.data.items.length === 0 ? (
        <EmptyState icon={Users} title="Nobody is checked in" description="Members you check in appear here until they leave." />
      ) : (
        <ul className="max-h-[32rem] divide-y divide-line overflow-y-auto" aria-label="Members inside now">
          {present.data.items.map((v) => (
            <li key={v.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1.5 text-sm">
                  <MemberName m={v.member} />
                  {v.method === 'QR' && <Badge>Card</Badge>}
                  {v.overrideReason && <Badge tone="warning">Override</Badge>}
                </p>
                <p className="text-xs text-ink-muted tabular-nums">
                  In at {formatTime(v.checkInAt)} · {formatDuration(minutesSince(v.checkInAt, now))}
                  {showBranch && ` · ${v.branch.name}`}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                loading={checkOut.isPending && checkOut.variables === v.id}
                onClick={() => checkOut.mutate(v.id)}
                aria-label={`Check out ${v.member.fullName}`}
              >
                <LogOut /> <span className="hidden sm:inline">Check out</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function CheckInPage() {
  const { can, session, branchId: appBranchId } = useApp();
  const currency = session.tenant?.currency ?? 'INR';
  const { deskBranchId, needsPicker, setPicked } = useDeskBranch();
  const [mode, setMode] = useState<'search' | 'scan'>('search');
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [last, setLast] = useState<CheckInResultDto | null>(null);
  const checkOut = useCheckOut();
  const checkIn = useCheckIn(deskBranchId, (r) => {
    setLast(r);
    setScan(null);
  });

  if (!can('attendance.mark')) return <NoAccess message="Your role cannot check members in." />;
  if (!deskBranchId) {
    return <NoAccess message="You have no branch to check members in at. Ask the owner to give you a branch." />;
  }

  async function lookUpCard(token: string) {
    setLookingUp(true);
    setMode('scan');
    try {
      const r = await api.get<{ member: CheckInMemberDto; eligibility: EligibilityDto }>(
        `/attendance/eligibility${qs({ branchId: deskBranchId, cardToken: token })}`,
      );
      setScan({ token, ...r });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLookingUp(false);
    }
  }

  const deskBranchName = session.branches.find((b) => b.id === deskBranchId)?.name;

  return (
    <>
      <PageHeader
        title="Check-in"
        description={needsPicker ? 'Find a member or scan their card.' : `Checking in at ${deskBranchName ?? 'your branch'}.`}
        actions={
          needsPicker && (
            <Select aria-label="Desk branch" className="w-auto" value={deskBranchId} onChange={(e) => setPicked(e.target.value)}>
              {session.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  Desk: {b.name}
                </option>
              ))}
            </Select>
          )
        }
      />

      {last && (
        <div
          role="status"
          className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-brand-200 bg-brand-50 px-5 py-4"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-brand-700" aria-hidden />
            <div>
              <p className="font-medium text-brand-800">
                {last.checkIn.member.fullName} checked in at {formatTime(last.checkIn.checkInAt)}
              </p>
              <p className="text-sm text-brand-800/80">
                {last.checkIn.overrideReason ? `Override: ${last.checkIn.overrideReason}` : last.eligibility.message}
              </p>
              {last.eligibility.balanceDue !== '0.00' && (
                <p className="text-sm font-medium text-warn-700">{money(last.eligibility.balanceDue, currency)} due: collect it at the desk.</p>
              )}
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setLast(null)}>
            Dismiss
          </Button>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <div className="flex gap-1 border-b border-line px-3" role="tablist" aria-label="Check-in method">
            {(
              [
                ['search', 'Search', Search],
                ['scan', 'Scan card', ScanLine],
              ] as const
            ).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                onClick={() => setMode(value)}
                className={cn(
                  'inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium',
                  mode === value ? 'border-brand-600 text-ink' : 'border-transparent text-ink-muted hover:text-ink',
                )}
              >
                <Icon className="size-4" aria-hidden /> {label}
              </button>
            ))}
          </div>
          {mode === 'search' ? (
            <SearchPanel branchId={deskBranchId} currency={currency} checkIn={checkIn} checkOut={checkOut} onCard={(t) => void lookUpCard(t)} />
          ) : (
            <ScanPanel
              result={scan}
              lookingUp={lookingUp}
              onCard={(t) => void lookUpCard(t)}
              onNext={() => setScan(null)}
              currency={currency}
              checkIn={checkIn}
              checkOut={checkOut}
            />
          )}
        </Card>
        {can('attendance.read') && <PresentList branchId={appBranchId === 'all' ? 'all' : deskBranchId} showBranch={appBranchId === 'all'} />}
      </div>
      {checkIn.overrideDialog}
    </>
  );
}
