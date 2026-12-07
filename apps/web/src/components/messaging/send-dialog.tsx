'use client';

import {
  type SendMessageInput,
  type SendPreviewDto,
  type SendResultDto,
  templateProblems,
  TEMPLATE_VARIABLES,
  type TemplateVariable,
  variablesFor,
} from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Eye, Send } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Checkbox, Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { Badge } from '@/components/ui/primitives';
import { NO_ERRORS, toActionErrors, type ActionErrors } from '@/lib/action-errors';
import { api, newIdempotencyKey } from '@/lib/api';
import { CHANNEL_LABEL, invalidateMessaging, useTemplates } from '@/lib/messaging-queries';
import { VariablePicker } from './variable-picker';

export type Recipients = SendMessageInput['recipients'];

/**
 * Sends a message to members. A preview (dry run) always comes first, so staff see how many
 * members will get it, who will be skipped and why, and the first message exactly as sent.
 */
export function SendMessageDialog({
  open,
  onOpenChange,
  recipients,
  recipientLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  recipients: Recipients;
  /** "Neha Kapoor" or "Memberships expiring in 7 days". */
  recipientLabel: string;
}) {
  const qc = useQueryClient();
  const templates = useTemplates(open);
  const [mode, setMode] = useState<'template' | 'email'>('template');
  const [templateId, setTemplateId] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [preview, setPreview] = useState<SendPreviewDto | null>(null);
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);

  const usable = useMemo(
    () => (templates.data ?? []).filter((t) => t.isActive && templateProblems(`${t.subject}\n${t.body}`, 'MANUAL').length === 0),
    [templates.data],
  );
  const chosen = usable.find((t) => t.id === templateId);

  const payload = (dryRun: boolean): SendMessageInput =>
    mode === 'template'
      ? { recipients, templateId, marketing, dryRun }
      : { recipients, subject, body, marketing, dryRun };

  // Any change invalidates the preview, and makes the next send a new action.
  function changed<T>(set: (v: T) => void) {
    return (v: T) => {
      set(v);
      setPreview(null);
      setErrors(NO_ERRORS);
      setKey(newIdempotencyKey());
    };
  }

  async function runPreview() {
    setBusy('preview');
    setErrors(NO_ERRORS);
    try {
      setPreview(await api.post<SendPreviewDto>('/messaging/send', payload(true)));
    } catch (err) {
      setErrors(toActionErrors(err));
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    setBusy('send');
    try {
      const res = await api.post<SendResultDto>('/messaging/send', payload(false), { idempotencyKey: key });
      const parts = [`${res.ready} message${res.ready === 1 ? '' : 's'} ${res.queued ? 'queued' : 'saved'}`];
      if (res.skipped) parts.push(`${res.skipped} not sent (see the delivery log)`);
      toast.success(parts.join(', '));
      if (!res.queued && res.ready) toast.info('The background worker is not connected, so they will go out once it runs.');
      await invalidateMessaging(qc);
      onOpenChange(false);
    } catch (err) {
      setErrors(toActionErrors(err));
    } finally {
      setBusy(null);
    }
  }

  const insert = (v: TemplateVariable) => changed(setBody)(`${body}{{${v}}}`);
  const canPreview = mode === 'template' ? !!templateId : !!subject.trim() && !!body.trim();

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title="Send a message"
      description={<>To: {recipientLabel}</>}
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={!!busy}>
            Cancel
          </Button>
          {preview ? (
            <Button onClick={() => void send()} loading={busy === 'send'} disabled={preview.ready === 0}>
              <Send /> Send {preview.ready} message{preview.ready === 1 ? '' : 's'}
            </Button>
          ) : (
            <Button onClick={() => void runPreview()} loading={busy === 'preview'} disabled={!canPreview}>
              <Eye /> Preview
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <FormError message={errors.form} />
        <div className="flex gap-2" role="radiogroup" aria-label="Message type">
          {(['template', 'email'] as const).map((m) => (
            <Button
              key={m}
              role="radio"
              aria-checked={mode === m}
              variant={mode === m ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => changed(setMode)(m)}
            >
              {m === 'template' ? 'Use a template' : 'Write an email'}
            </Button>
          ))}
        </div>

        {mode === 'template' ? (
          <Field
            label="Template"
            required
            error={errors.fields.templateId}
            hint={
              usable.length === 0 && templates.isSuccess ? (
                <>
                  No templates can be sent by hand yet. <Link href="/messages/templates" className="text-brand-700 hover:underline">Add one</Link>.
                </>
              ) : (
                'SMS and WhatsApp can only send templates approved by the provider.'
              )
            }
          >
            {(p) => (
              <Select {...p} value={templateId} onChange={(e) => changed(setTemplateId)(e.target.value)}>
                <option value="">Choose…</option>
                {usable.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} · {CHANNEL_LABEL[t.channel]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : (
          <>
            <Field label="Subject" required error={errors.fields.subject}>
              {(p) => <Input {...p} value={subject} maxLength={200} onChange={(e) => changed(setSubject)(e.target.value)} />}
            </Field>
            <Field label="Message" required error={errors.fields.body} hint="Sent by email. Placeholders are filled in for each member.">
              {(p) => <Textarea {...p} value={body} maxLength={2000} rows={6} onChange={(e) => changed(setBody)(e.target.value)} />}
            </Field>
            <VariablePicker variables={variablesFor('MANUAL')} onPick={insert} />
          </>
        )}

        <Checkbox
          checked={marketing || chosen?.category === 'MARKETING'}
          disabled={chosen?.category === 'MARKETING'}
          onChange={(e) => changed(setMarketing)(e.target.checked)}
          label="This is a promotion"
          hint="Promotions go only to members who agreed to receive them. Reminders and notices go to everyone who has not opted out."
        />

        {preview && (
          <div className="space-y-3 rounded-xl border border-line bg-canvas/60 p-4 text-sm">
            <p className="font-medium text-ink">
              {preview.ready} of {preview.recipients} member{preview.recipients === 1 ? '' : 's'} will get this
            </p>
            {preview.skipped.length > 0 && (
              <ul className="space-y-1">
                {preview.skipped.map((s) => (
                  <li key={s.reason} className="flex items-center gap-2 text-ink-muted">
                    <Badge tone="warning">{s.count} skipped</Badge> {s.reason}
                  </li>
                ))}
              </ul>
            )}
            {preview.sample && (
              <div className="rounded-lg border border-line bg-surface p-3">
                <p className="mb-1 text-xs text-ink-muted">
                  Example: {preview.sample.member} · {preview.sample.recipient || 'no address'}
                </p>
                {preview.sample.subject && <p className="font-medium text-ink">{preview.sample.subject}</p>}
                <p className="whitespace-pre-wrap text-ink">{preview.sample.body}</p>
              </div>
            )}
          </div>
        )}
        <p className="text-xs text-ink-muted">
          Placeholders available here: {variablesFor('MANUAL').map((v) => TEMPLATE_VARIABLES[v].label.toLowerCase()).join(', ')}.
        </p>
      </div>
    </Dialog>
  );
}
