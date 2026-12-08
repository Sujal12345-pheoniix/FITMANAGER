'use client';

import { type MemberCommunicationDto, type MemberProfileDto, passwordSchema } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { BellRing, LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Checkbox, Field, FormError, Input } from '@/components/ui/form';
import { Card, CardHeader, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { pk, useMyProfile } from '@/lib/portal-queries';
import { currentPushState, disablePush, enablePush, forgetPushOnSignOut, type PushState } from '@/lib/push-client';

const PREFS: { key: keyof MemberCommunicationDto; label: string; hint: string }[] = [
  { key: 'email', label: 'Email', hint: 'Receipts and reminders by email' },
  { key: 'sms', label: 'SMS', hint: 'Reminders by text message' },
  { key: 'whatsapp', label: 'WhatsApp', hint: 'Reminders and receipts on WhatsApp' },
  { key: 'marketing', label: 'Offers and news', hint: 'Occasional offers from the gym' },
];

function Preferences({ profile }: { profile: MemberProfileDto }) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState<keyof MemberCommunicationDto | null>(null);
  async function toggle(key: keyof MemberCommunicationDto, value: boolean) {
    setSaving(key);
    try {
      const next = await api.put<MemberProfileDto>('/me/preferences', { ...profile.preferences, [key]: value });
      qc.setQueryData(pk.profile, next);
      toast.success('Saved');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(null);
    }
  }
  return (
    <Card>
      <CardHeader title="Messages from the gym" description="Choose how the gym may contact you." />
      <div className="space-y-4 px-5 py-4">
        {PREFS.map((p) => (
          <Checkbox
            key={p.key}
            label={p.label}
            hint={p.hint}
            checked={profile.preferences[p.key]}
            disabled={saving !== null}
            onChange={(e) => void toggle(p.key, e.target.checked)}
          />
        ))}
      </div>
    </Card>
  );
}

const PUSH_TEXT: Record<PushState, string> = {
  on: 'On for this device.',
  off: 'Get a notification on this device when the gym replies or your membership changes.',
  blocked: 'Notifications are blocked for this site. Allow them in your browser settings, then come back.',
  unsupported: 'This browser cannot show notifications. You will still see everything under the bell.',
  'needs-install': 'On iPhone and iPad, add this app to your Home Screen first (Share → Add to Home Screen), then open it from there.',
};

function PushCard({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void currentPushState().then(setState).catch(() => setState('unsupported'));
  }, []);
  if (!publicKey) return null;

  async function run(fn: () => Promise<PushState>) {
    setBusy(true);
    try {
      setState(await fn());
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Notifications on this device" />
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <p className="flex max-w-md items-start gap-2 text-sm text-ink-muted">
          <BellRing className="mt-0.5 size-4 shrink-0" aria-hidden />
          {state ? PUSH_TEXT[state] : 'Checking…'}
        </p>
        {state === 'on' && (
          <Button variant="secondary" loading={busy} onClick={() => void run(disablePush)}>
            Turn off
          </Button>
        )}
        {state === 'off' && (
          <Button loading={busy} onClick={() => void run(() => enablePush(publicKey))}>
            Turn on
          </Button>
        )}
      </div>
    </Card>
  );
}

const pwSchema = z
  .object({ currentPassword: z.string().min(1, 'Required'), newPassword: passwordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
type PwValues = z.infer<typeof pwSchema>;

function PasswordCard() {
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PwValues>({ resolver: zodResolver(pwSchema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });

  async function onSubmit(values: PwValues) {
    setFormError(null);
    try {
      await api.post('/auth/password/change', { currentPassword: values.currentPassword, newPassword: values.newPassword });
      reset();
      toast.success('Password changed. Other devices have been signed out.');
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <Card>
      <CardHeader title="Password" />
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4 px-5 py-4">
        <FormError message={formError} />
        <Field label="Current password" error={errors.currentPassword?.message}>
          {(p) => <Input {...p} type="password" autoComplete="current-password" {...register('currentPassword')} />}
        </Field>
        <Field label="New password" error={errors.newPassword?.message} hint="At least 10 characters, with a letter and a number.">
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('newPassword')} />}
        </Field>
        <Field label="Confirm new password" error={errors.confirm?.message}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('confirm')} />}
        </Field>
        <Button type="submit" loading={isSubmitting}>
          Change password
        </Button>
      </form>
    </Card>
  );
}

export default function MemberSettingsPage() {
  const profile = useMyProfile();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    await forgetPushOnSignOut();
    try {
      await api.post('/auth/logout');
    } catch (err) {
      toast.error(errorMessage(err));
      setSigningOut(false);
      return;
    }
    window.location.assign('/login');
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight text-ink">Account</h1>
      {profile.isPending ? (
        <Card>
          <LoadingRows rows={4} />
        </Card>
      ) : profile.isError ? (
        <Card>
          <ErrorState message={errorMessage(profile.error)} onRetry={() => void profile.refetch()} />
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader title="Your details" description="To change these, please ask the front desk." />
            <dl className="divide-y divide-line text-sm">
              {[
                ['Name', profile.data.fullName],
                ['Member ID', profile.data.memberCode],
                ['Phone', profile.data.phone],
                ['Email', profile.data.email ?? '—'],
                ['Home branch', profile.data.homeBranchName],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 px-5 py-3">
                  <dt className="text-ink-muted">{k}</dt>
                  <dd className="text-right font-medium break-all text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          <PushCard publicKey={profile.data.pushPublicKey} />
          <Preferences profile={profile.data} />
        </>
      )}
      <PasswordCard />
      <Button variant="secondary" className="w-full" loading={signingOut} onClick={() => void signOut()}>
        <LogOut /> Sign out
      </Button>
    </div>
  );
}
