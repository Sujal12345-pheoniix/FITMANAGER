'use client';

import { formatMinutes, timeToMinutes, WEEKDAYS, type TrainerDetailDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FormError, Input, Select } from '@/components/ui/form';
import { EmptyState } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { toActionErrors, NO_ERRORS, type ActionErrors } from '@/lib/action-errors';
import { invalidateTrainers } from '@/lib/operations-queries';
import { useApp } from '@/lib/session';

interface ShiftRow {
  key: string;
  weekday: number;
  branchId: string;
  start: string;
  end: string;
}

const fmt = (t: string) => formatMinutes(timeToMinutes(t));

function ScheduleEditor({ trainer, open, onOpenChange }: { trainer: TrainerDetailDto; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const { session } = useApp();
  // Mounted only while open, so it always starts from the saved schedule.
  const [rows, setRows] = useState<ShiftRow[]>(() =>
    trainer.shifts.map((s) => ({ key: s.id, weekday: s.weekday, branchId: s.branchId, start: s.start, end: s.end })),
  );
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  const update = (i: number, patch: Partial<ShiftRow>) => setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  const rowError = (i: number) => errors.fields[`shifts.${i}.start`] ?? errors.fields[`shifts.${i}.end`] ?? errors.fields[`shifts.${i}.branchId`];

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`${trainer.fullName}’s weekly schedule`}
      description="The hours this trainer works each week. Shifts on the same day must not overlap."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setErrors(NO_ERRORS);
              try {
                await api.put(`/trainers/${trainer.id}/shifts`, {
                  shifts: rows.map(({ weekday, branchId, start, end }) => ({ weekday, branchId, start, end })),
                });
                await invalidateTrainers(qc);
                toast.success('Schedule saved');
                onOpenChange(false);
              } catch (err) {
                setErrors(toActionErrors(err));
              } finally {
                setBusy(false);
              }
            }}
          >
            Save schedule
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <FormError message={errors.form} />
        {rows.length === 0 && <p className="text-sm text-ink-muted">No shifts. Add the first one below.</p>}
        {rows.map((row, i) => (
          <div key={row.key}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-[8rem_minmax(0,1fr)_7rem_7rem_auto]">
              <Select aria-label="Day" value={row.weekday} onChange={(e) => update(i, { weekday: Number(e.target.value) })}>
                {WEEKDAYS.map((w) => (
                  <option key={w.value} value={w.value}>
                    {w.long}
                  </option>
                ))}
              </Select>
              <Select aria-label="Branch" value={row.branchId} onChange={(e) => update(i, { branchId: e.target.value })}>
                {session.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
              <Input aria-label="Starts" type="time" value={row.start} onChange={(e) => update(i, { start: e.target.value })} aria-invalid={!!rowError(i) || undefined} />
              <Input aria-label="Ends" type="time" value={row.end} onChange={(e) => update(i, { end: e.target.value })} aria-invalid={!!rowError(i) || undefined} />
              <Button variant="ghost" size="icon" aria-label="Remove shift" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
            {rowError(i) && (
              <p className="mt-1 text-[13px] text-danger-700" role="alert">
                {rowError(i)}
              </p>
            )}
          </div>
        ))}
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            const prev = rows[rows.length - 1];
            setRows((r) => [
              ...r,
              {
                key: crypto.randomUUID(),
                weekday: prev ? (prev.weekday % 7) + 1 : 1,
                branchId: prev?.branchId ?? trainer.homeBranch.id,
                start: prev?.start ?? '06:00',
                end: prev?.end ?? '12:00',
              },
            ]);
          }}
        >
          <Plus /> Add shift
        </Button>
      </div>
    </Dialog>
  );
}

export function ScheduleTab({ trainer }: { trainer: TrainerDetailDto }) {
  const { can } = useApp();
  const [editing, setEditing] = useState(false);
  const manage = can('trainers.manage');
  const hours = trainer.shifts.reduce((sum, s) => sum + (timeToMinutes(s.end) - timeToMinutes(s.start)), 0) / 60;
  const multiBranch = new Set(trainer.shifts.map((s) => s.branchId)).size > 1;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
        <p className="text-sm text-ink-muted">{trainer.shifts.length ? `${hours % 1 ? hours.toFixed(1) : hours} ${hours === 1 ? 'hour' : 'hours'} a week` : 'No regular hours set'}</p>
        {manage && (
          <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
            <Pencil /> Edit schedule
          </Button>
        )}
      </div>
      {trainer.shifts.length === 0 ? (
        <EmptyState icon={CalendarClock} title="No weekly schedule" description="Set the days and hours this trainer works." />
      ) : (
        <ul className="divide-y divide-line">
          {WEEKDAYS.map((w) => {
            const day = trainer.shifts.filter((s) => s.weekday === w.value);
            return (
              <li key={w.value} className="flex gap-4 px-5 py-3 text-sm">
                <span className="w-24 shrink-0 font-medium text-ink">{w.long}</span>
                {day.length === 0 ? (
                  <span className="text-ink-faint">Off</span>
                ) : (
                  <span className="flex flex-wrap gap-x-4 gap-y-1 text-ink">
                    {day.map((s) => (
                      <span key={s.id} className="tabular-nums">
                        {fmt(s.start)} – {fmt(s.end)}
                        {multiBranch && <span className="text-ink-muted"> · {s.branchName}</span>}
                      </span>
                    ))}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {manage && editing && <ScheduleEditor trainer={trainer} open onOpenChange={setEditing} />}
    </>
  );
}
