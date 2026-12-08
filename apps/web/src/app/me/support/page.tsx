'use client';

import { SUPPORT_CATEGORIES, SUPPORT_CATEGORY_LABELS, type SupportCategory, type SupportTicketDetailDto } from '@fitmanager/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, LifeBuoy, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { SupportStatusBadge } from '@/components/portal/conversation';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormError, Input, Select, Textarea } from '@/components/ui/form';
import { Card, EmptyState, ErrorState, LoadingRows } from '@/components/ui/primitives';
import { NO_ERRORS, toActionErrors, type ActionErrors } from '@/lib/action-errors';
import { api, errorMessage, newIdempotencyKey } from '@/lib/api';
import { formatDateTimeShort } from '@/lib/format';
import { invalidateMe, useMySupport } from '@/lib/portal-queries';

function NewRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [category, setCategory] = useState<SupportCategory>('MEMBERSHIP');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<ActionErrors>(NO_ERRORS);
  const [key] = useState(newIdempotencyKey);

  async function submit() {
    setBusy(true);
    setErrors(NO_ERRORS);
    try {
      const t = await api.post<SupportTicketDetailDto>('/me/support', { category, subject, message }, { idempotencyKey: key });
      await invalidateMe(qc);
      toast.success('Sent to the gym');
      onOpenChange(false);
      router.push(`/me/support/${t.id}`);
    } catch (err) {
      setErrors(toActionErrors(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title="Message the gym"
      description="The front desk will reply here."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="new-support" loading={busy}>
            Send
          </Button>
        </>
      }
    >
      <form
        id="new-support"
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <FormError message={errors.form} />
        <Field label="About" error={errors.fields.category}>
          {(f) => (
            <Select {...f} value={category} onChange={(e) => setCategory(e.target.value as SupportCategory)}>
              {SUPPORT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {SUPPORT_CATEGORY_LABELS[c]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Subject" error={errors.fields.subject} required>
          {(f) => <Input {...f} value={subject} maxLength={120} onChange={(e) => setSubject(e.target.value)} />}
        </Field>
        <Field label="Message" error={errors.fields.message} required>
          {(f) => <Textarea {...f} value={message} maxLength={2000} onChange={(e) => setMessage(e.target.value)} />}
        </Field>
      </form>
    </Dialog>
  );
}

export default function SupportPage() {
  const q = useMySupport();
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Help</h1>
          <p className="mt-1 text-sm text-ink-muted">Questions, requests or feedback for the gym.</p>
        </div>
        <Button onClick={() => setCreating(true)}>
          <Plus /> New
        </Button>
      </div>
      <Card>
        {q.isPending ? (
          <LoadingRows rows={3} />
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        ) : q.data.length === 0 ? (
          <EmptyState
            icon={LifeBuoy}
            title="No messages yet"
            description="Ask about your membership, report a problem or share feedback."
            action={<Button onClick={() => setCreating(true)}>Message the gym</Button>}
          />
        ) : (
          <ul className="divide-y divide-line">
            {q.data.map((t) => (
              <li key={t.id}>
                <Link href={`/me/support/${t.id}`} className="flex items-center gap-3 px-5 py-3.5 hover:bg-subtle">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate font-medium text-ink">{t.subject}</p>
                    </div>
                    <p className="truncate text-sm text-ink-muted">{t.preview}</p>
                    <div className="mt-1 flex items-center gap-2 text-xs text-ink-muted">
                      <SupportStatusBadge status={t.status} awaitingReply={t.awaitingReply} />
                      <span>{formatDateTimeShort(t.lastMessageAt)}</span>
                    </div>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-ink-faint" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {creating && <NewRequestDialog open onOpenChange={setCreating} />}
    </div>
  );
}

