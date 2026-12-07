'use client';

import type { TrainerAssignmentDto, TrainerDetailDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { UserPlus, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { MemberPicker, type PickedMember } from '@/components/members/member-picker';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, FormError, Input, Textarea } from '@/components/ui/form';
import { EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { toActionErrors, NO_ERRORS, type ActionErrors } from '@/lib/action-errors';
import { formatDate } from '@/lib/format';
import { invalidateTrainers, useTrainerAssignments } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

function AssignDialog({ trainer, open, onOpenChange }: { trainer: TrainerDetailDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const { session } = useApp();
  const [member, setMember] = useState<PickedMember | null>(null);
  const [startDate, setStartDate] = useState(session.tenant!.today);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setMember(null);
    setNotes('');
    setErrors(NO_ERRORS);
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : !busy && close())}
      title={`Assign a member to ${trainer.fullName}`}
      description="A member has one trainer at a time."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!member}
            onClick={async () => {
              if (!member) return;
              setBusy(true);
              setErrors(NO_ERRORS);
              try {
                await api.post(`/trainers/${trainer.id}/assignments`, { memberId: member.id, startDate, notes });
                await invalidateTrainers(qc);
                toast.success(`${member.fullName} assigned to ${trainer.fullName}`);
                close();
              } catch (err) {
                setErrors(toActionErrors(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Assign
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors.form} />
        <Field label="Member" required error={errors.fields.memberId}>
          {(p) => <MemberPicker value={member} onChange={setMember} invalid={!!p['aria-invalid']} describedBy={p['aria-describedby']} />}
        </Field>
        <Field label="Starting" required error={errors.fields.startDate}>
          {(p) => <Input {...p} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value as typeof startDate)} />}
        </Field>
        <Field label="Notes" error={errors.fields.notes} hint="Goals, injuries, preferred times.">
          {(p) => <Textarea {...p} className="min-h-20" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
        </Field>
      </div>
    </Dialog>
  );
}

export function ClientsTab({ trainer }: { trainer: TrainerDetailDto }) {
  const { can } = useApp();
  const qc = useQueryClient();
  const [history, setHistory] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const list = useTrainerAssignments(trainer.id, history);
  const manage = can('trainers.manage');

  const columns: Column<TrainerAssignmentDto>[] = [
    {
      key: 'member',
      header: 'Member',
      cell: (a) => (
        <div>
          {can('members.read') ? (
            <Link href={`/members/${a.member.id}`} className="font-medium text-ink hover:text-brand-700 hover:underline">
              {a.member.fullName}
            </Link>
          ) : (
            <span className="font-medium text-ink">{a.member.fullName}</span>
          )}
          <p className="text-xs text-ink-muted">{a.member.memberCode}</p>
        </div>
      ),
    },
    {
      key: 'period',
      header: 'With this trainer',
      cell: (a) => (
        <span className="text-ink-muted">
          {a.endDate ? `${formatDate(a.startDate)} – ${formatDate(a.endDate)}` : `Since ${formatDate(a.startDate)}`}
        </span>
      ),
    },
    { key: 'notes', header: 'Notes', hideBelow: 'md', cell: (a) => <span className="line-clamp-2 max-w-80 text-ink-muted">{a.notes || '—'}</span> },
    {
      key: 'actions',
      header: '',
      className: 'w-0 text-right',
      cell: (a) =>
        manage && !a.endDate ? (
          <ConfirmDialog
            title={`End ${a.member.fullName}’s training with ${trainer.fullName}?`}
            description="The assignment ends today and is kept in the history. You can then assign the member to another trainer."
            confirmLabel="End assignment"
            onConfirm={async () => {
              try {
                await api.post(`/trainers/assignments/${a.id}/end`, {});
                await invalidateTrainers(qc);
                toast.success('Assignment ended');
              } catch (err) {
                toast.error(errorMessage(err));
              }
            }}
            trigger={(open) => (
              <Button variant="ghost" size="sm" onClick={open}>
                End
              </Button>
            )}
          />
        ) : null,
    },
  ];

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <Checkbox label="Include past clients" checked={history} onChange={(e) => setHistory(e.target.checked)} />
        {manage && trainer.isActive && (
          <Button size="sm" onClick={() => setAssigning(true)}>
            <UserPlus /> Assign member
          </Button>
        )}
      </div>
      {list.isPending ? (
        <LoadingRows />
      ) : list.isError ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState icon={Users} title={history ? 'No clients yet' : 'No current clients'} description="Members assigned to this trainer appear here." />
      ) : (
        <DataTable caption="Clients" columns={columns} rows={list.data} rowKey={(a) => a.id} />
      )}
      {manage && <AssignDialog trainer={trainer} open={assigning} onOpenChange={setAssigning} />}
    </>
  );
}
