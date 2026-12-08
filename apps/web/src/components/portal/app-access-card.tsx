'use client';

import type { AppInviteResultDto, MemberDetailDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input } from '@/components/ui/form';
import { Badge, Card } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { bk } from '@/lib/billing-queries';
import { formatDateTimeShort } from '@/lib/format';

const STATUS = {
  NONE: { label: 'Not invited', tone: 'neutral' },
  INVITED: { label: 'Invited', tone: 'info' },
  ACTIVE: { label: 'Using the app', tone: 'success' },
  DISABLED: { label: 'Turned off', tone: 'danger' },
} as const;

function AccessDialog({ member, enable, onClose }: { member: MemberDetailDto; enable: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await api.put(`/members/${member.id}/app-access`, { enabled: enable, reason });
      await qc.invalidateQueries({ queryKey: bk.member(member.id) });
      toast.success(enable ? 'App access turned back on' : 'App access turned off. The member has been signed out.');
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      size="sm"
      title={enable ? 'Turn app access back on' : 'Turn off app access'}
      description={
        enable
          ? `${member.fullName} can sign in to the member app again.`
          : `${member.fullName} is signed out everywhere and cannot sign in until access is turned back on.`
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant={enable ? 'primary' : 'danger'} type="submit" form="app-access" loading={busy}>
            {enable ? 'Turn on' : 'Turn off'}
          </Button>
        </>
      }
    >
      <form
        id="app-access"
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormError message={error} />
        <Field label="Reason" required hint="Kept in the audit log.">
          {(f) => <Input {...f} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </form>
    </Dialog>
  );
}

/** Member app sign-in, managed by staff with members.write. */
export function AppAccessCard({ member }: { member: MemberDetailDto }) {
  const qc = useQueryClient();
  const access = member.appAccess;
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState<AppInviteResultDto | null>(null);
  const [dialog, setDialog] = useState<'on' | 'off' | null>(null);
  if (!access || member.archived) return null;

  async function sendInvite() {
    setBusy(true);
    try {
      const res = await api.post<AppInviteResultDto>(`/members/${member.id}/app-invite`);
      setInvite(res);
      await qc.invalidateQueries({ queryKey: bk.member(member.id) });
      toast.success(res.emailSent ? `Invite emailed to ${res.access.email}` : 'Invite created. Email is not set up, so share the link yourself.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy. Select the link and copy it.');
    }
  }

  const s = STATUS[access.status];
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-subtle text-ink-muted">
            <Smartphone className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 text-sm">
            <div className="flex items-center gap-2">
              <p className="font-medium text-ink">Member app</p>
              <Badge tone={s.tone}>{s.label}</Badge>
            </div>
            <p className="text-ink-muted">
              {access.status === 'NONE' &&
                (member.email
                  ? 'Invite them to see their membership, check in with their phone and message the gym.'
                  : 'Add an email address to invite this member to the app.')}
              {access.status === 'INVITED' && `Invite sent to ${access.email}. They have not signed up yet.`}
              {access.status === 'ACTIVE' &&
                `Signs in as ${access.email}${access.lastLoginAt ? ` · last signed in ${formatDateTimeShort(access.lastLoginAt)}` : ''}.`}
              {access.status === 'DISABLED' && `Access is turned off for ${access.email}.`}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {access.status === 'NONE' && member.email && (
            <Button size="sm" loading={busy} onClick={() => void sendInvite()}>
              Invite to app
            </Button>
          )}
          {access.status === 'INVITED' && (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void sendInvite()}>
              Resend invite
            </Button>
          )}
          {(access.status === 'ACTIVE' || access.status === 'INVITED') && (
            <Button size="sm" variant="secondary" onClick={() => setDialog('off')}>
              Turn off
            </Button>
          )}
          {access.status === 'DISABLED' && (
            <Button size="sm" variant="secondary" onClick={() => setDialog('on')}>
              Turn back on
            </Button>
          )}
        </div>
      </div>
      {invite && (
        <div className="mt-4 rounded-lg border border-line bg-canvas p-3 text-sm">
          <p className="text-ink-muted">
            {invite.emailSent ? 'Emailed. You can also share this link (valid for 7 days, one use):' : 'Share this link with the member (valid for 7 days, one use):'}
          </p>
          <div className="mt-2 flex gap-2">
            <Input readOnly value={invite.inviteUrl} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" className="h-9" />
            <Button size="sm" variant="secondary" onClick={() => void copy(invite.inviteUrl)} aria-label="Copy invite link">
              <Copy />
            </Button>
          </div>
        </div>
      )}
      {dialog && <AccessDialog member={member} enable={dialog === 'on'} onClose={() => setDialog(null)} />}
    </Card>
  );
}
