'use client';

import {
  formatMinutes,
  sumMoney,
  timeToMinutes,
  TRAINING_SESSION_STATUSES,
  type TrainerDetailDto,
  type TrainingSessionDto,
  type TrainingSessionStatus,
} from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Ban, CalendarPlus, CheckCircle2, ClipboardList, Pencil, UserX } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { ActionMenu } from '@/components/ui/menu';
import { Badge, EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { toActionErrors, NO_ERRORS, type ActionErrors } from '@/lib/action-errors';
import { formatDate, money, type Tone } from '@/lib/format';
import { invalidateTrainers, useTrainerAssignments, useTrainerSessions } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

export const SESSION_STATUS: Record<TrainingSessionStatus, { label: string; tone: Tone }> = {
  SCHEDULED: { label: 'Scheduled', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  NO_SHOW: { label: 'No-show', tone: 'warning' },
};

/** Whether the viewer may log or change this trainer's sessions (a trainer: only their own). */
export function useMayLogSessions(trainer: TrainerDetailDto): boolean {
  const { can, session } = useApp();
  if (!can('trainers.sessions')) return false;
  if (can('trainers.manage')) return true;
  return session.role !== 'TRAINER' || trainer.isSelf;
}

/** The month input's value: 'YYYY-MM'. */
export function MonthInput({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <Input aria-label="Month" type="month" className="w-auto" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
  );
}

function sessionBody(s: TrainingSessionDto, status: TrainingSessionStatus) {
  return {
    memberId: s.member?.id ?? null,
    branchId: s.branch.id,
    date: s.date,
    startTime: s.startTime,
    durationMinutes: s.durationMinutes,
    status,
    notes: s.notes,
  };
}

function SessionDialog({ trainer, editing, onClose }: { trainer: TrainerDetailDto; editing: TrainingSessionDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { session } = useApp();
  const today = session.tenant!.today;
  const clients = useTrainerAssignments(trainer.id, false);
  const [memberId, setMemberId] = useState(editing?.member?.id ?? '');
  const [branchId, setBranchId] = useState(
    editing?.branch.id ?? (session.branches.some((b) => b.id === trainer.homeBranch.id) ? trainer.homeBranch.id : (session.branches[0]?.id ?? '')),
  );
  const [date, setDate] = useState<string>(editing?.date ?? today);
  const [startTime, setStartTime] = useState(editing?.startTime ?? '');
  const [duration, setDuration] = useState(String(editing?.durationMinutes ?? 60));
  const [status, setStatus] = useState<TrainingSessionStatus>(editing?.status ?? 'COMPLETED');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);

  const memberOptions = (clients.data ?? []).map((a) => a.member);
  if (editing?.member && !memberOptions.some((m) => m.id === editing.member!.id)) memberOptions.unshift(editing.member);
  const future = date > today;

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={editing ? 'Edit session' : `Log a session for ${trainer.fullName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErrors(NO_ERRORS);
              const body = {
                memberId: memberId || null,
                branchId,
                date,
                startTime: startTime || null,
                durationMinutes: Number(duration),
                status,
                notes,
              };
              try {
                if (editing) await api.patch(`/trainers/sessions/${editing.id}`, body);
                else await api.post(`/trainers/${trainer.id}/sessions`, body);
                await invalidateTrainers(qc);
                toast.success(editing ? 'Session updated' : 'Session logged');
                onClose();
              } catch (err) {
                setErrors(toActionErrors(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            {editing ? 'Save changes' : 'Log session'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors.form} />
        <Field label="Member" error={errors.fields.memberId} hint={memberOptions.length === 0 ? 'This trainer has no clients yet.' : 'Only this trainer’s clients are listed.'}>
          {(p) => (
            <Select {...p} value={memberId} onChange={(e) => setMemberId(e.target.value)}>
              <option value="">No specific member</option>
              {memberOptions.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fullName} ({m.memberCode})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date" required error={errors.fields.date}>
            {(p) => <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
          <Field label="Start time" error={errors.fields.startTime}>
            {(p) => <Input {...p} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />}
          </Field>
          <Field label="Length (minutes)" required error={errors.fields.durationMinutes}>
            {(p) => <Input {...p} type="number" min={5} max={600} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} />}
          </Field>
          <Field label="Branch" required error={errors.fields.branchId}>
            {(p) => (
              <Select {...p} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                {session.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field label="Status" required error={errors.fields.status} hint={future && status !== 'SCHEDULED' ? 'A session in the future can only be scheduled.' : undefined}>
          {(p) => (
            <Select {...p} value={status} onChange={(e) => setStatus(e.target.value as TrainingSessionStatus)}>
              {TRAINING_SESSION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {SESSION_STATUS[s].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Notes" error={errors.fields.notes}>
          {(p) => <Textarea {...p} className="min-h-20" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}

export function SessionsTab({ trainer }: { trainer: TrainerDetailDto }) {
  const { can, session } = useApp();
  const qc = useQueryClient();
  const currency = session.tenant?.currency ?? 'INR';
  const [month, setMonth] = useState(session.tenant!.today.slice(0, 7));
  const [dialog, setDialog] = useState<{ editing: TrainingSessionDto | null } | null>(null);
  const sessions = useTrainerSessions(trainer.id, month);
  const mayLog = useMayLogSessions(trainer);

  async function setStatus(s: TrainingSessionDto, status: TrainingSessionStatus) {
    try {
      await api.patch(`/trainers/sessions/${s.id}`, sessionBody(s, status));
      await invalidateTrainers(qc);
      toast.success(`Marked ${SESSION_STATUS[status].label.toLowerCase()}`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const list = sessions.data ?? [];
  const completed = list.filter((s) => s.status === 'COMPLETED');
  const scheduled = list.filter((s) => s.status === 'SCHEDULED').length;
  const rated = completed.every((s) => s.rate !== null);
  const earned = rated ? sumMoney(completed.map((s) => s.rate!)) : null;

  const columns: Column<TrainingSessionDto>[] = [
    {
      key: 'when',
      header: 'When',
      cell: (s) => (
        <div className="whitespace-nowrap">
          <p className="text-ink">{formatDate(s.date)}</p>
          <p className="text-xs text-ink-muted">
            {s.startTime ? formatMinutes(timeToMinutes(s.startTime)) : 'Any time'} · {s.durationMinutes} min
          </p>
        </div>
      ),
    },
    {
      key: 'member',
      header: 'Member',
      cell: (s) =>
        s.member ? (
          can('members.read') ? (
            <Link href={`/members/${s.member.id}`} className="text-ink hover:text-brand-700 hover:underline">
              {s.member.fullName}
            </Link>
          ) : (
            s.member.fullName
          )
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    { key: 'branch', header: 'Branch', hideBelow: 'lg', cell: (s) => <span className="text-ink-muted">{s.branch.name}</span> },
    { key: 'notes', header: 'Notes', hideBelow: 'xl', cell: (s) => <span className="line-clamp-1 max-w-56 text-ink-muted">{s.notes || '—'}</span> },
    {
      key: 'status',
      header: 'Status',
      cell: (s) => (
        <span className="flex flex-wrap gap-1">
          <Badge tone={SESSION_STATUS[s.status].tone}>{SESSION_STATUS[s.status].label}</Badge>
          {s.paid && <Badge tone="success">Paid</Badge>}
        </span>
      ),
    },
    ...(list.some((s) => s.rate !== null)
      ? [
          {
            key: 'rate',
            header: 'Rate',
            hideBelow: 'md' as const,
            className: 'text-right tabular-nums',
            cell: (s: TrainingSessionDto) => (s.status === 'COMPLETED' && s.rate !== null ? money(s.rate, currency) : <span className="text-ink-faint">—</span>),
          },
        ]
      : []),
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (s) =>
        mayLog && !s.paid ? (
          <ActionMenu
            label="Session actions"
            actions={[
              { label: 'Mark completed', icon: <CheckCircle2 />, onSelect: () => void setStatus(s, 'COMPLETED'), hidden: s.status === 'COMPLETED' || s.date > session.tenant!.today },
              { label: 'Mark no-show', icon: <UserX />, onSelect: () => void setStatus(s, 'NO_SHOW'), hidden: s.status === 'NO_SHOW' || s.date > session.tenant!.today },
              { label: 'Cancel session', icon: <Ban />, onSelect: () => void setStatus(s, 'CANCELLED'), hidden: s.status === 'CANCELLED' },
              { label: 'Edit', icon: <Pencil />, onSelect: () => setDialog({ editing: s }) },
            ]}
          />
        ) : null,
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <MonthInput value={month} onChange={setMonth} />
          {sessions.data && (
            <p className="text-sm text-ink-muted">
              {completed.length} completed · {scheduled} scheduled
              {earned !== null && completed.length > 0 && ` · ${money(earned, currency)} in session pay`}
            </p>
          )}
        </div>
        {mayLog && trainer.isActive && (
          <Button size="sm" onClick={() => setDialog({ editing: null })}>
            <CalendarPlus /> Log session
          </Button>
        )}
      </div>
      {sessions.isPending ? (
        <LoadingRows />
      ) : sessions.isError ? (
        <ErrorState message={errorMessage(sessions.error)} onRetry={() => void sessions.refetch()} />
      ) : list.length === 0 ? (
        <EmptyState icon={ClipboardList} title="No sessions this month" description="Log personal-training sessions to track them and work out session pay." />
      ) : (
        <DataTable caption="Training sessions" columns={columns} rows={list} rowKey={(s) => s.id} />
      )}
      {dialog && <SessionDialog trainer={trainer} editing={dialog.editing} onClose={() => setDialog(null)} />}
    </>
  );
}
