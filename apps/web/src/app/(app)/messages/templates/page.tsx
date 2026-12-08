'use client';

import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CHANNELS,
  PROVIDER_TEMPLATE_CHANNELS,
  SUBJECT_CHANNELS,
  type NotificationCategory,
  type NotificationChannel,
  renderTemplate,
  SAMPLE_VALUES,
  templateProblems,
  type TemplateDto,
  type TemplateVariable,
  TEMPLATE_VARIABLES,
} from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChannelLabel, MessagesTabs } from '@/components/messaging/common';
import { VariablePicker } from '@/components/messaging/variable-picker';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { ActionMenu } from '@/components/ui/menu';
import { Badge, Card, EmptyState, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { DataTable, type Column } from '@/components/ui/table';
import { NO_ERRORS, toActionErrors, type ActionErrors } from '@/lib/action-errors';
import { api, errorMessage } from '@/lib/api';
import { CATEGORY_LABEL, CHANNEL_LABEL, invalidateMessaging, useTemplates } from '@/lib/messaging-queries';
import { useApp } from '@/lib/session';

const ALL_VARIABLES = Object.keys(TEMPLATE_VARIABLES) as TemplateVariable[];

interface Draft {
  name: string;
  channel: NotificationChannel;
  category: NotificationCategory;
  subject: string;
  body: string;
  providerTemplateId: string;
  language: string;
  isActive: boolean;
}

const EMPTY: Draft = { name: '', channel: 'EMAIL', category: 'REMINDER', subject: '', body: '', providerTemplateId: '', language: 'en', isActive: true };

function TemplateDialog({ template, onClose }: { template: TemplateDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(template ? { ...template } : EMPTY);
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((prev) => ({ ...prev, [k]: v }));

  // Email and app messages have a subject/title and free text; SMS and WhatsApp use pre-approved templates.
  const isEmail = (SUBJECT_CHANNELS as readonly string[]).includes(d.channel);
  const isApp = d.channel === 'APP';
  const problems = [...templateProblems(isEmail ? d.subject : ''), ...templateProblems(d.body)];

  function insert(v: TemplateVariable) {
    const el = bodyRef.current;
    const token = `{{${v}}}`;
    const at = el?.selectionStart ?? d.body.length;
    const next = d.body.slice(0, at) + token + d.body.slice(el?.selectionEnd ?? at);
    set('body', next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + token.length, at + token.length);
    });
  }

  async function save() {
    setBusy(true);
    setErrors(NO_ERRORS);
    const body = { ...d, subject: isEmail ? d.subject : '', providerTemplateId: isEmail ? '' : d.providerTemplateId };
    try {
      if (template) await api.put(`/messaging/templates/${template.id}`, body);
      else await api.post('/messaging/templates', body);
      toast.success(template ? 'Template saved' : 'Template added');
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
      title={template ? 'Edit template' : 'New template'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void save()} loading={busy}>
            {template ? 'Save changes' : 'Add template'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors.form} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Name" required error={errors.fields.name} className="sm:col-span-3">
            {(p) => <Input {...p} value={d.name} maxLength={80} onChange={(e) => set('name', e.target.value)} />}
          </Field>
          <Field label="Channel" required error={errors.fields.channel} hint={template?.ruleCount ? 'Fixed while automations use it' : undefined}>
            {(p) => (
              <Select {...p} value={d.channel} disabled={!!template?.ruleCount} onChange={(e) => set('channel', e.target.value as NotificationChannel)}>
                {NOTIFICATION_CHANNELS.map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABEL[c]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Kind" required error={errors.fields.category} hint={d.category === 'MARKETING' ? 'Only to members who agreed' : undefined}>
            {(p) => (
              <Select {...p} value={d.category} onChange={(e) => set('category', e.target.value as NotificationCategory)}>
                {NOTIFICATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {(PROVIDER_TEMPLATE_CHANNELS as readonly string[]).includes(d.channel) && (
            <Field label="Language" error={errors.fields.language} hint="e.g. en, en_US, hi">
              {(p) => <Input {...p} value={d.language} maxLength={10} onChange={(e) => set('language', e.target.value)} />}
            </Field>
          )}
        </div>

        {isEmail ? (
          <Field
            label={isApp ? 'Title' : 'Subject'}
            required
            error={errors.fields.subject}
            hint={isApp ? 'Shown in the member app inbox and as the phone notification title. Members without the app get nothing.' : undefined}
          >
            {(p) => <Input {...p} value={d.subject} maxLength={200} onChange={(e) => set('subject', e.target.value)} />}
          </Field>
        ) : (
          <Field
            label={d.channel === 'WHATSAPP' ? 'Approved WhatsApp template name' : 'DLT template ID'}
            required
            error={errors.fields.providerTemplateId}
            hint={
              d.channel === 'WHATSAPP'
                ? 'The name approved in WhatsApp Manager. Its {{1}}, {{2}}… are filled with the values below, in order.'
                : 'The template registered with MSG91 / DLT. Name its variables like the placeholders below (##first_name##).'
            }
          >
            {(p) => <Input {...p} value={d.providerTemplateId} maxLength={120} onChange={(e) => set('providerTemplateId', e.target.value)} />}
          </Field>
        )}

        <Field
          label={isEmail ? 'Message' : 'Message text (must match the approved template)'}
          required
          error={errors.fields.body}
        >
          {(p) => <Textarea {...p} ref={bodyRef} rows={7} maxLength={2000} value={d.body} onChange={(e) => set('body', e.target.value)} />}
        </Field>
        <VariablePicker variables={ALL_VARIABLES} onPick={insert} />

        <div className="rounded-xl border border-line bg-canvas/60 p-4 text-sm">
          <p className="mb-2 text-xs font-medium tracking-wide text-ink-muted uppercase">Preview with sample values</p>
          {problems.length > 0 ? (
            <ul className="list-disc space-y-0.5 pl-5 text-danger-700">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <>
              {isEmail && d.subject && <p className="mb-1 font-medium text-ink">{renderTemplate(d.subject, SAMPLE_VALUES)}</p>}
              <p className="whitespace-pre-wrap text-ink">{d.body ? renderTemplate(d.body, SAMPLE_VALUES) : <span className="text-ink-muted">Start typing…</span>}</p>
            </>
          )}
        </div>
        <Checkbox checked={d.isActive} onChange={(e) => set('isActive', e.target.checked)} label="Turned on" hint="Turned-off templates are not sent, by automations or by hand." />
      </div>
    </Dialog>
  );
}

export default function TemplatesPage() {
  const { can } = useApp();
  const qc = useQueryClient();
  const templates = useTemplates(can('notifications.read'));
  const [editing, setEditing] = useState<TemplateDto | 'new' | null>(null);
  const [adding, setAdding] = useState(false);
  const manage = can('notifications.manage');

  if (!can('notifications.read')) return <NoAccess message="Your role cannot view message templates." />;

  async function addRecommended() {
    setAdding(true);
    try {
      const r = await api.post<{ templates: number; rules: number }>('/messaging/templates/recommended');
      toast.success(r.templates || r.rules ? `Added ${r.templates} templates and ${r.rules} automations` : 'You already have all of them');
      await invalidateMessaging(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setAdding(false);
    }
  }

  async function remove(t: TemplateDto) {
    try {
      await api.delete(`/messaging/templates/${t.id}`);
      toast.success('Template deleted');
      await invalidateMessaging(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function toggle(t: TemplateDto) {
    try {
      await api.put(`/messaging/templates/${t.id}`, { ...t, isActive: !t.isActive });
      toast.success(t.isActive ? 'Template turned off' : 'Template turned on');
      await invalidateMessaging(qc);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  const columns: Column<TemplateDto>[] = [
    {
      key: 'name',
      header: 'Template',
      cell: (t) => (
        <div className="min-w-0">
          <p className="font-medium text-ink">{t.name}</p>
          <p className="max-w-md truncate text-xs text-ink-muted">{t.subject || t.body}</p>
        </div>
      ),
    },
    { key: 'channel', header: 'Channel', hideBelow: 'sm', cell: (t) => <ChannelLabel channel={t.channel} /> },
    { key: 'kind', header: 'Kind', hideBelow: 'lg', cell: (t) => <span className="text-ink-muted">{CATEGORY_LABEL[t.category]}</span> },
    {
      key: 'used',
      header: 'Automations',
      hideBelow: 'xl',
      cell: (t) => <span className="text-ink-muted tabular-nums">{t.ruleCount || '—'}</span>,
    },
    { key: 'state', header: 'State', cell: (t) => (t.isActive ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>) },
    {
      key: 'actions',
      header: '',
      className: 'w-0',
      cell: (t) =>
        manage ? (
          <div className="flex items-center">
            <ActionMenu
              label={`Actions for ${t.name}`}
              actions={[
                { label: 'Edit', icon: <Pencil />, onSelect: () => setEditing(t) },
                { label: t.isActive ? 'Turn off' : 'Turn on', onSelect: () => void toggle(t) },
              ]}
            />
            {t.ruleCount === 0 && (
              <ConfirmDialog
                title="Delete this template?"
                description={`“${t.name}” will be removed. Templates already used to send messages are kept for the log and can only be turned off.`}
                confirmLabel="Delete"
                onConfirm={() => remove(t)}
                trigger={(open) => (
                  <Button variant="ghost" size="icon" aria-label={`Delete ${t.name}`} onClick={open}>
                    <Trash2 />
                  </Button>
                )}
              />
            )}
          </div>
        ) : null,
    },
  ];

  return (
    <>
      <PageHeader
        title="Messages"
        description="Reusable messages. Placeholders like {{first_name}} are filled in for each member."
        actions={
          manage && (
            <>
              <Button variant="secondary" onClick={() => void addRecommended()} loading={adding}>
                <Sparkles /> Add recommended
              </Button>
              <Button onClick={() => setEditing('new')}>
                <Plus /> New template
              </Button>
            </>
          )
        }
      />
      <MessagesTabs />
      <Card>
        {templates.isPending ? (
          <LoadingRows rows={5} />
        ) : templates.isError ? (
          <ErrorState message={errorMessage(templates.error)} onRetry={() => void templates.refetch()} />
        ) : templates.data.length === 0 ? (
          <EmptyState
            icon={FileText}
            title="No templates yet"
            description="Start with the recommended set: renewal and expiry reminders, receipts, a welcome and birthday wishes, all by email."
            action={
              manage ? (
                <Button onClick={() => void addRecommended()} loading={adding}>
                  <Sparkles /> Add recommended templates
                </Button>
              ) : undefined
            }
          />
        ) : (
          <DataTable caption="Message templates" columns={columns} rows={templates.data} rowKey={(t) => t.id} />
        )}
      </Card>
      {editing && <TemplateDialog template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}
