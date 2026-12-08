'use client';

import { loginSchema, type LoginInput, type SessionDto } from '@fitmanager/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Field, FormError, Input } from '@/components/ui/form';
import { api } from '@/lib/api';
import { applyApiError } from '@/lib/forms';
import { homePath, useSessionQuery, useSetSession } from '@/lib/session';

/** Only same-site relative paths are allowed as a post-login destination (no open redirect). */
function safeNext(next: string | null): string | null {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : null;
}

function destination(s: SessionDto, next: string | null) {
  const home = homePath(s);
  const wanted = safeNext(next);
  if (!wanted || home === '/platform') return home;
  // Members only use the member app; staff never land in it.
  const isMemberPath = wanted === '/me' || wanted.startsWith('/me/');
  return isMemberPath === (s.role === 'MEMBER') ? wanted : home;
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const setSession = useSetSession();
  const { data: existing } = useSessionQuery();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  // Already signed in: go straight to the app.
  useEffect(() => {
    if (existing) router.replace(destination(existing, params.get('next')));
  }, [existing, params, router]);

  async function onSubmit(values: LoginInput) {
    setFormError(null);
    try {
      const s = await api.post<SessionDto>('/auth/login', values);
      setSession(s);
      router.replace(destination(s, params.get('next')));
    } catch (err) {
      setFormError(applyApiError(err, setError));
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
      <FormError message={formError} />
      <Field label="Email" error={errors.email?.message}>
        {(p) => <Input {...p} type="email" autoComplete="email" autoFocus {...register('email')} />}
      </Field>
      <Field label="Password" error={errors.password?.message}>
        {(p) => <Input {...p} type="password" autoComplete="current-password" {...register('password')} />}
      </Field>
      <div className="flex justify-end">
        <Link href="/forgot-password" className="text-sm font-medium text-brand-700 hover:underline">
          Forgot password?
        </Link>
      </div>
      <Button type="submit" size="lg" className="w-full" loading={isSubmitting}>
        Sign in
      </Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
      <p className="mt-1 mb-8 text-sm text-ink-muted">Sign in to manage your gym.</p>
      <Suspense>
        <LoginForm />
      </Suspense>
    </>
  );
}
