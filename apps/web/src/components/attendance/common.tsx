'use client';

import type { CheckInMemberDto, CheckInResultDto, EligibilityDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Textarea } from '@/components/ui/form';
import { Badge } from '@/components/ui/primitives';
import { api, ApiError, errorMessage } from '@/lib/api';
import { formatTime, money } from '@/lib/format';
import { invalidateAttendance } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';
import { cn } from '@/lib/utils';

/** "Can enter" / "Inside" / the reason they can't. Never colour alone: every state has an icon and words. */
export function EligibilityBadge({ e }: { e: EligibilityDto }) {
  if (e.openVisit) {
    return (
      <Badge tone="info">
        <Clock className="size-3" aria-hidden /> Inside since {formatTime(e.openVisit.checkInAt)}
      </Badge>
    );
  }
  return e.eligible ? (
    <Badge tone="success">
      <CheckCircle2 className="size-3" aria-hidden /> Can enter
    </Badge>
  ) : (
    <Badge tone="danger">
      <XCircle className="size-3" aria-hidden /> Not allowed
    </Badge>
  );
}

/** The one-line reason under a member's name, plus any unpaid balance (shown, never blocking). */
export function EligibilityLine({ e, currency, className }: { e: EligibilityDto; currency: string; className?: string }) {
  return (
    <p className={cn('text-sm', className)}>
      <span className={e.eligible || e.openVisit ? 'text-ink-muted' : 'text-danger-700'}>
        {e.openVisit ? `Checked in at ${e.openVisit.branchName}` : e.message}
        {e.eligible && e.subscription && !e.openVisit && ` · ${e.subscription.daysLeft} day${e.subscription.daysLeft === 1 ? '' : 's'} left`}
      </span>
      {e.balanceDue !== '0.00' && (
        <span className="ml-1 inline-flex items-center gap-1 font-medium text-warn-700">
          · <AlertTriangle className="size-3.5" aria-hidden /> {money(e.balanceDue, currency)} due
        </span>
      )}
    </p>
  );
}

interface CheckInTarget {
  member: CheckInMemberDto;
  eligibility: EligibilityDto;
  /** Set when the member was identified by a scanned card. */
  cardToken?: string;
}

/**
 * Checks a member in at the desk branch. Eligible members go straight in; anyone else needs a
 * written reason from staff holding attendance.override (recorded and audited by the API).
 */
export function useCheckIn(branchId: string | null, onDone?: (r: CheckInResultDto) => void) {
  const qc = useQueryClient();
  const { can } = useApp();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [overriding, setOverriding] = useState<CheckInTarget | null>(null);

  async function submit(t: CheckInTarget, overrideReason?: string): Promise<boolean> {
    if (!branchId) return false;
    setBusyId(t.member.id);
    try {
      const body = t.cardToken ? { branchId, cardToken: t.cardToken, overrideReason } : { branchId, memberId: t.member.id, overrideReason };
      const r = await api.post<CheckInResultDto>('/attendance/check-ins', body);
      await invalidateAttendance(qc);
      toast.success(`${r.checkIn.member.fullName} checked in`, {
        description: overrideReason ? 'Let in by override. This is recorded in the audit log.' : r.eligibility.message,
      });
      onDone?.(r);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NOT_ELIGIBLE' && can('attendance.override') && !overrideReason) {
        setOverriding(t);
        return false;
      }
      if (err instanceof ApiError && err.code === 'ALREADY_CHECKED_IN') await invalidateAttendance(qc);
      if (overrideReason) throw err;
      toast.error(errorMessage(err));
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return {
    busyId,
    /** Starts a check-in: straight through when allowed, via the override dialog otherwise. */
    start(t: CheckInTarget) {
      if (!t.eligibility.eligible && !t.eligibility.openVisit) {
        if (can('attendance.override')) setOverriding(t);
        else toast.error(`${t.eligibility.message}. Only a manager can let this member in.`);
        return Promise.resolve(false);
      }
      return submit(t);
    },
    overrideDialog: (
      <OverrideDialog
        target={overriding}
        onClose={() => setOverriding(null)}
        onSubmit={async (reason) => {
          if (overriding && (await submit(overriding, reason))) setOverriding(null);
        }}
      />
    ),
  };
}

function OverrideDialog({
  target,
  onClose,
  onSubmit,
}: {
  target: CheckInTarget | null;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!target) return null;
  const tooShort = reason.trim().length < 3;
  const close = () => {
    if (busy) return;
    setReason('');
    setError(null);
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && close()}
      title={`Let ${target.member.fullName} in anyway?`}
      description={target.eligibility.message}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            loading={busy}
            disabled={tooShort}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onSubmit(reason.trim());
                setReason('');
              } catch (err) {
                setError(errorMessage(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Check in with override
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={error} />
        <p className="text-sm text-ink-muted">The visit is marked as an override. Your name and this reason go to the audit log.</p>
        <Field label="Reason" required hint="For example: renewing at the counter today, paid in cash.">
          {(p) => <Textarea {...p} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="min-h-20" autoFocus />}
        </Field>
      </div>
    </Dialog>
  );
}
