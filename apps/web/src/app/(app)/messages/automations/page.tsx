'use client';

import {
  describeOffset,
  NOTIFICATION_TRIGGERS,
  type NotificationTrigger,
  OFFSET_LIMITS,
  type RuleDto,
  templateProblems,
  TRIGGER_INFO,
} from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChannelLabel, MessagesTabs } from '@/components/messaging/common';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, FormError, Input, Select } from '@/components/ui/form';
import { Badge, Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { NO_ERRORS, toActionErrors, type ActionErrors } from '@/lib/action-errors';
import { api, errorMessage } from '@/lib/api';
import { CHANNEL_LABEL, invalidateMessaging, useMessagingSettings, useRules, useTemplates } from '@/lib/messaging-queries';
import { useApp } from '@/lib/session';

type When = 'before' | 'on' | 'after';

function RuleDialog({ rule, onClose }: { rule: RuleDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const templates = useTemplates();
  const [name, setName] = useState(rule?.name ?? '');
  const [trigger, setTrigger] = useState<NotificationTrigger>(rule?.trigger ?? 'MEMBERSHIP_EXPIRY');
  const [days, setDays] = useState(Math.abs(rule?.offsetDays ?? 7));
  const [when, setWhen] = useState<When>(!rule ? 'before' : rule.offsetDays < 0 ? 'before' : rule.offsetDays > 0 ? 'after' : 'on');
  const [templateId, setTemplateId] = useState(rule?.template.id ?? '');
  const [isEnabled, setIsEnabled] = useState(rule?.isEnabled ?? true);
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);

  const kind = TRIGGER_INFO[trigger].offset;
  const offsetDays = kind === 'none' ? 0 : kind === 'after_start' ? days : when === 'on' ? 0 : when === 'before' ? -days : days;
  // Only templates that can be filled for this kind of message.
  const fitting = (templates.data ?? []).filter((t) => templateProblems(`${t.subject}\n${t.body}`, trigger).length === 0);

  async function save() {
    setBusy(true);
    setErrors(NO_ERRORS);
    const body = { name, trigger, offsetDays, templateId, isEnabled };
    try {
      if (rule) await api.put(`/messaging/rules/${rule.id}`, body);
      else await api.post('/messaging/rules', body);
      toast.success(rule ? 'Automation saved' : 'Automation added');
      await invalidateMessaging(qc);
      onClose();
    } catch (err) {
      setErrors(toActionErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={rule ? 'Edit automation' : 'New automation'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            {rule ? 'Save changes' : 'Add automation'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors.form} />
        <Field label="Name" required error={errors.fields.name}>
          {(p) => <Input {...p} value={name} maxLength={80} placeholder="Renewal reminder, 7 days before" onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label="When" required error={errors.fields.trigger}>
          {(p) => (
            <Select
              {...p}
              value={trigger}
              onChange={(e) => {
                setTrigger(e.target.value as NotificationTrigger);
                setTemplateId('');
              }}
            >
              {NOTIFICATION_TRIGGERS.map((t) => (
                <option key={t} value={t}>
                  {TRIGGER_INFO[t].label}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {kind !== 'none' && (
          <div className="flex flex-wrap items-end gap-3">
            {!(kind === 'expiry' && when === 'on') && (
              <Field label="Days" error={errors.fields.offsetDays} className="w-28">
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    min={kind === 'after_start' ? 0 : 1}
                    max={OFFSET_LIMITS.max}
                    value={days}
                    onChange={(e) => setDays(Math.max(0, Math.min(OFFSET_LIMITS.max, Number(e.target.value) || 0)))}
                  />
                )}
              </Field>
            )}
            {kind === 'expiry' ? (
              <Field label="Timing" className="flex-1">
                {(p) => (
                  <Select {...p} value={when} onChange={(e) => setWhen(e.target.value as When)}>
                    <option value="before">before the membership ends</option>
                    <option value="on">on the expiry day</option>
                    <option value="after">after it ended (not renewed)</option>
                  </Select>
                )}
              </Field>
            ) : (
              <p className="pb-2.5 text-sm text-ink-muted">days after the membership starts, if a balance is still due</p>
            )}
          </div>
        )}
        <p className="rounded-lg bg-canvas px-3 py-2 text-sm text-ink-muted">Sends: {describeOffset(trigger, offsetDays)}</p>
        <Field
          label="Template"
          required
          error={errors.fields.templateId}
          hint={
            templates.isSuccess && fitting.length === 0 ? (
              <>
                No template fits this message yet. <Link href="/messages/templates" className="text-brand-700 hover:underline">Create one</Link>.
              </>
            ) : (
              'Only templates whose placeholders can be filled for this message are listed.'
            )
          }
        >
          {(p) => (
            <Select {...p} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">Choose…</option>
              {fitting.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {CHANNEL_LABEL[t.channel]}
                  {t.isActive ? '' : ' (off)'}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Checkbox checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} label="Turned on" />
      </div>
    </Dialog>
  );
}

export default function AutomationsPage() {
  const { can } = useApp();
  const qc = useQueryClient();
  const rules = useRules(can('notifications.read'));
  const settings = useMessagingSettings(can('notifications.read'));
  const [editing, setEditing] = useState<RuleDto | 'new' | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const manage = can('notifications.manage');

  if (!can('notifications.read')) return <NoAccess message="Your role cannot view automations." />;

  async function toggle(r: RuleDto) {
    setToggling(r.id);
    try {
      await api.patch(`/messaging/rules/${r.id}`, { isEnabled: !r.isEnabled });
      await invalidateMessaging(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setToggling(null);
    }
  }

  async function remove(r: RuleDto) {
    try {
      await api.delete(`/messaging/rules/${r.id}`);
      toast.success('Automation deleted');
      await invalidateMessaging(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const columns: Column<RuleDto>[] = [
    {
      key: 'name',
      header: 'Automation',
      cell: (r) => (
        <div>
          <p className="font-medium text-ink">{r.name}</p>
          <p className="text-xs text-ink-muted">
            {TRIGGER_INFO[r.trigger].label} · {r.timing}
          </p>
        </div>
      ),
    },
    {
      key: 'template',
      header: 'Sends',
      hideBelow: 'sm',
      cell: (r) => (
        <div>
          <p className="text-ink">{r.template.name}</p>
          <ChannelLabel channel={r.template.channel} className="text-xs text-ink-muted" />
          {!r.template.isActive && <Badge tone="warning" className="ml-2">Template off</Badge>}
        </div>
      ),
    },
    {
      key: 'on',
      header: 'On',
      cell: (r) => (
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            role="switch"
            className="size-4 accent-brand-600"
            checked={r.isEnabled}
            disabled={!manage || toggling === r.id}
            onChange={() => void toggle(r)}
            aria-label={`${r.name} ${r.isEnabled ? 'on' : 'off'}`}
          />
          <span className="text-sm text-ink-muted">{r.isEnabled ? 'On' : 'Off'}</span>
        </label>
      ),
    },
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (r) =>
        manage ? (
          <div className="flex items-center">
            <Button variant="ghost" size="icon" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>
              <Pencil />
            </Button>
            <ConfirmDialog
              title="Delete this automation?"
              description={`“${r.name}” stops sending. An automation that already sent messages is kept for the log; turn it off instead.`}
              confirmLabel="Delete"
              onConfirm={() => remove(r)}
              trigger={(open) => (
                <Button variant="ghost" size="icon" aria-label={`Delete ${r.name}`} onClick={open}>
                  <Trash2 />
                </Button>
              )}
            />
          </div>
        ) : null,
    },
  ];

  const s = settings.data;
  return (
    <>
      <PageHeader
        title="Messages"
        description="Messages that go out on their own: reminders before and after expiry, balance reminders, receipts, welcomes and birthdays."
        actions={
          manage && (
            <Button onClick={() => setEditing('new')}>
              <Plus /> New automation
            </Button>
          )
        }
      />
      <MessagesTabs />
      {s && (
        <p className="mb-4 text-sm text-ink-muted">
          {s.remindersEnabled
            ? `Daily reminders run once a day after ${String(s.reminderHour).padStart(2, '0')}:00 (${s.timezone}). Receipts and welcomes go out when they happen.`
            : 'Daily reminders are paused in Channels & settings. Receipts and welcomes still go out when they happen.'}
        </p>
      )}
      <Card>
        {rules.isPending ? (
          <LoadingRows rows={5} />
        ) : rules.isError ? (
          <ErrorState message={errorMessage(rules.error)} onRetry={() => void rules.refetch()} />
        ) : rules.data.length === 0 ? (
          <EmptyState
            icon={Workflow}
            title="No automations yet"
            description="Add the recommended templates to get renewal reminders, receipts and more, or create your own."
            action={
              manage ? (
                <Button asChild variant="secondary">
                  <Link href="/messages/templates">Go to templates</Link>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <DataTable caption="Automations" columns={columns} rows={rules.data} rowKey={(r) => r.id} />
        )}
      </Card>
      {editing && <RuleDialog rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}
