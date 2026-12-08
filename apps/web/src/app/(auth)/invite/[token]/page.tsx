'use client';

import { nameSchema, passwordSchema, type SessionDto } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { LinkIcon } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input } from '@/components/ui/form';
import { Skeleton } from '@/components/ui/primitives';
import { api, errorMessage } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { homePath, useSessionQuery, useSetSession } from '@/lib/session';
import { titleCase } from '@/lib/utils';

interface InvitePreview {
  email: string;
  name: string;
  role: string;
  gymName: string;
}

const schema = z
  .object({ name: nameSchema, password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Passwords do not match' });
type Values = z.infer<typeof schema>;

export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const setSession = useSetSession();
  // If someone is already signed in on this browser, writes must carry their CSRF token.
  useSessionQuery();
  const [formError, setFormError] = useState<string | null>(null);
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<InvitePreview>(`/auth/invite/${encodeURIComponent(token)}`),
    retry: false,
  });
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', password: '', confirm: '' } });

  useEffect(() => {
    if (invite.data) reset({ name: invite.data.name, password: '', confirm: '' });
  }, [invite.data, reset]);

  async function onSubmit(values: Values) {
    setFormError(null);
    try {
      const s = await api.post<SessionDto>('/auth/invite/accept', {
        token,
        name: values.name,
        password: values.password,
      });
      setSession(s);
      toast.success(`Welcome to ${s.tenant?.name ?? 'FitManager'}`);
      router.replace(homePath(s));
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  if (invite.isPending) {
    return (
      <div className="space-y-4" role="status" aria-label="Loading invitation">
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  if (invite.isError) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-danger-50 text-danger-600">
          <LinkIcon className="size-6" aria-hidden />
        </div>
        <h1 className="text-xl font-semibold">Invitation unavailable</h1>
        <p className="mt-2 text-sm text-ink-muted">{errorMessage(invite.error)}</p>
        <Button asChild variant="secondary" className="mt-6 w-full">
          <Link href="/login">Go to sign in</Link>
        </Button>
      </div>
    );
  }

  const data = invite.data;
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Join {data.gymName}</h1>
      <p className="mt-1 mb-8 text-sm text-ink-muted">
        {data.role === 'MEMBER' ? (
          <>Set up the member app to see your membership, check in with your phone and message the gym. Your login is{' '}</>
        ) : (
          <>
            You’re invited as <b className="text-ink">{titleCase(data.role)}</b>. Set up your account for{' '}
          </>
        )}
        <b className="text-ink">{data.email}</b>.
      </p>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
        <FormError message={formError} />
        <Field label="Your name" error={errors.name?.message}>
          {(p) => <Input {...p} autoComplete="name" {...register('name')} />}
        </Field>
        <Field label="Password" error={errors.password?.message} hint="At least 10 characters, with a letter and a number.">
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('password')} />}
        </Field>
        <Field label="Confirm password" error={errors.confirm?.message}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" {...register('confirm')} />}
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
          Create account
        </Button>
      </form>
    </>
  );
}
