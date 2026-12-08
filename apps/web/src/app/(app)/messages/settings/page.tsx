'use client';

import type { MessagingSettingsDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ChannelLabel, MessagesTabs } from '@/components/messaging/common';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, FormError, Input, Select } from '@/components/ui/form';
import { Badge, Card, CardHeader, ErrorState, LoadingRows, NoAccess, PageHeader } from '@/components/ui/primitives';
import { NO_ERRORS, toActionErrors, type ActionErrors } from '@/lib/action-errors';
import { api, errorMessage } from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { invalidateMessaging, useMessagingSettings } from '@/lib/messaging-queries';
import { useApp } from '@/lib/session';

const SETUP: Record<string, string> = {
  EMAIL: 'Set SMTP_URL on the server (any SMTP service: Amazon SES, Postmark, Zoho, Gmail SMTP…).',
  SMS: 'Set MSG91_AUTH_KEY on the server, and register each SMS template with DLT.',
  APP: 'Always available: messages go to the member app inbox. For notifications on members’ phones, set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY on the server.',
  WHATSAPP: 'Set WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID (WhatsApp Cloud API). For delivery and read receipts, also WHATSAPP_APP_SECRET and the webhook.',
};

function SettingsForm({ s }: { s: MessagingSettingsDto }) {
  const qc = useQueryClient();
  const { can } = useApp();
  const [remindersEnabled, setEnabled] = useState(s.remindersEnabled);
  const [reminderHour, setHour] = useState(s.reminderHour);
  const [phoneCountryCode, setCode] = useState(s.phoneCountryCode);
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [busy, setBusy] = useState(false);
  const editable = can('settings.manage');
  const dirty = remindersEnabled !== s.remindersEnabled || reminderHour !== s.reminderHour || phoneCountryCode !== s.phoneCountryCode;

  async function save() {
    setBusy(true);
    setErrors(NO_ERRORS);
    try {
      await api.put('/messaging/settings', { remindersEnabled, reminderHour, phoneCountryCode });
      toast.success('Settings saved');
      await invalidateMessaging(qc);
    } catch (err) {
      setErrors(toActionErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Reminders" description={editable ? undefined : 'Only the gym owner can change these.'} />
      <div className="space-y-4 p-5">
        <FormError message={errors.form} />
        <Checkbox
          checked={remindersEnabled}
          disabled={!editable}
          onChange={(e) => setEnabled(e.target.checked)}
          label="Send daily reminders"
          hint="Expiry, unpaid-balance and birthday automations. Receipts and welcomes are not affected."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Send after" hint={`Local time, ${s.timezone}`} error={errors.fields.reminderHour}>
            {(p) => (
              <Select {...p} disabled={!editable} value={reminderHour} onChange={(e) => setHour(Number(e.target.value))}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Country code for phone numbers"
            hint="Used for numbers saved without one. 91 = India."
            error={errors.fields.phoneCountryCode}
          >
            {(p) => (
              <div className="flex items-center gap-2">
                <span className="text-ink-muted">+</span>
                <Input {...p} disabled={!editable} inputMode="numeric" maxLength={4} value={phoneCountryCode} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              </div>
            )}
          </Field>
        </div>
      </div>
      {editable && (
        <div className="flex justify-end border-t border-line bg-canvas/60 px-5 py-3">
          <Button onClick={() => void save()} loading={busy} disabled={!dirty}>
            Save changes
          </Button>
        </div>
      )}
    </Card>
  );
}

export default function MessagingSettingsPage() {
  const { can } = useApp();
  const settings = useMessagingSettings(can('notifications.read'));
  if (!can('notifications.read')) return <NoAccess message="Your role cannot view messaging settings." />;
  const s = settings.data;

  return (
    <>
      <PageHeader title="Messages" description="Which channels can send, and when the daily reminders go out." />
      <MessagesTabs />
      {settings.isPending ? (
        <Card>
          <LoadingRows rows={5} />
        </Card>
      ) : settings.isError || !s ? (
        <Card>
          <ErrorState message={errorMessage(settings.error)} onRetry={() => void settings.refetch()} />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Channels" description="Credentials are kept on the server, never in the browser." />
            <ul className="divide-y divide-line">
              {s.channels.map((c) => (
                <li key={c.channel} className="px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ChannelLabel channel={c.channel} className="font-medium text-ink" />
                    {c.configured ? (
                      <Badge tone="success">Connected · {c.provider}</Badge>
                    ) : c.simulated ? (
                      <Badge tone="info">Simulated (development)</Badge>
                    ) : (
                      <Badge tone="warning">Not set up</Badge>
                    )}
                  </div>
                  {!c.configured && <p className="mt-1.5 text-[13px] break-words text-ink-muted">{SETUP[c.channel]}</p>}
                </li>
              ))}
              <li className="px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-ink">Background worker queue</p>
                  {s.queueConnected ? <Badge tone="success">Connected</Badge> : <Badge tone="warning">Not connected</Badge>}
                </div>
                {!s.queueConnected && (
                  <p className="mt-1.5 text-[13px] text-ink-muted">Set REDIS_URL and run the worker (npm run dev:worker). Until then, messages wait in the outbox.</p>
                )}
              </li>
            </ul>
          </Card>
          <div className="space-y-6">
            <SettingsForm s={s} />
            <Card>
              <CardHeader title="Recent reminder runs" />
              {s.recentRuns.length === 0 ? (
                <p className="px-5 py-4 text-sm text-ink-muted">No runs yet. The first one happens after the reminder hour, while the worker is running.</p>
              ) : (
                <ul className="divide-y divide-line text-sm">
                  {s.recentRuns.map((r) => (
                    <li key={r.localDate} className="flex items-center justify-between gap-3 px-5 py-3">
                      <span className="shrink-0 whitespace-nowrap text-ink">{formatDate(r.localDate)}</span>
                      {r.error ? (
                        <span className="truncate text-danger-700" title={r.error}>
                          Failed: {r.error}
                        </span>
                      ) : r.finishedAt ? (
                        <span className="text-right text-ink-muted">
                          {r.created} message{r.created === 1 ? '' : 's'} · at {formatTime(r.finishedAt)}
                        </span>
                      ) : (
                        <Badge tone="info">Running</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
