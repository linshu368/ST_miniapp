'use client';

import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'next/navigation';
import {
  EMAIL_CODE_COOLDOWN_SECONDS,
  EmailAddressSchema,
  EmailCredentialsSchema,
  EmailRegistrationSchema,
  type EmailRegistration,
} from '@miniapp/shared';
import { useAuthCapabilities, useEmailAuth, useEmailCode } from '@/lib/api/auth';
import { ApiClientError } from '@/lib/api/client';
import { finishAuthNavigation, safeAuthReturn } from '@/lib/auth/session';
import { usePageReady } from '@/lib/perf/page-ready';

export type EmailAuthMode = 'login' | 'register' | 'forgot';

export function useEmailAuthModel(mode: EmailAuthMode) {
  const params = useSearchParams();
  const capabilities = useAuthCapabilities();
  const mutation = useEmailAuth();
  const code = useEmailCode();
  const form = useForm<EmailRegistration>({
    defaultValues: { email: '', password: '', token: '' },
  });
  const [notice, setNotice] = useState('');
  const [completed, setCompleted] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const inFlight = useRef(false);
  const target = safeAuthReturn(params.get('returnTo'));
  const href = (next: EmailAuthMode) => `/auth/${next}?returnTo=${encodeURIComponent(target)}`;
  usePageReady(`/auth/${mode}`, true, Boolean(capabilities.data));
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1_000)));
    tick();
    if (!deadline) return;
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [deadline]);

  async function sendCode() {
    if (inFlight.current || Date.now() < deadline || mode === 'login') return;
    const parsed = EmailAddressSchema.safeParse({ email: form.getValues('email') });
    form.clearErrors();
    mutation.reset();
    setNotice('');
    if (!parsed.success) {
      form.setError('email', { message: '请输入有效邮箱' }, { shouldFocus: true });
      return;
    }
    inFlight.current = true;
    try {
      const result = await code.mutateAsync({
        ...parsed.data,
        purpose: mode === 'register' ? 'register' : 'recovery',
      });
      setDeadline(
        Date.now() + Math.max(EMAIL_CODE_COOLDOWN_SECONDS, result.retryAfterSeconds) * 1_000
      );
      setNotice('验证码请求已受理，请查收邮箱及垃圾邮件。输入验证码后提交即可完成。');
    } catch (error) {
      if (
        error instanceof ApiClientError &&
        (error.status === 429 || error.status === 0 || error.code === 'AUTH_EMAIL_UNCONFIRMED')
      )
        setDeadline(Date.now() + EMAIL_CODE_COOLDOWN_SECONDS * 1_000);
    } finally {
      inFlight.current = false;
    }
  }

  const submit = form.handleSubmit(async (values) => {
    if (inFlight.current || completed) return;
    const parsed =
      mode === 'login'
        ? EmailCredentialsSchema.safeParse({ email: values.email, password: values.password })
        : EmailRegistrationSchema.safeParse(values);
    form.clearErrors();
    code.reset();
    setNotice('');
    if (!parsed.success) {
      form.setError('root', { message: '请检查邮箱、10–128 位密码和邮件中的验证码' });
      return;
    }
    inFlight.current = true;
    try {
      if (mode === 'login') {
        await mutation.mutateAsync({ action: 'login', body: parsed.data });
        form.reset();
        finishAuthNavigation(target);
      } else {
        const body = EmailRegistrationSchema.parse(values);
        await mutation.mutateAsync({
          action: mode === 'register' ? 'register/confirm' : 'recovery/confirm',
          body,
        });
        form.reset({ email: body.email, password: '', token: '' });
        setCompleted(true);
        setNotice(
          mode === 'register'
            ? '注册成功，请使用邮箱和密码登录。'
            : '密码已更新，请使用新密码重新登录。'
        );
      }
    } catch {
      // The API mutation owns the sanitized, actionable failure.
    } finally {
      inFlight.current = false;
    }
  });
  return {
    params,
    capabilities,
    form,
    mutation,
    code,
    notice,
    completed,
    seconds,
    target,
    href,
    submit,
    sendCode,
    enabled: capabilities.data?.email === true,
    busy: mutation.isPending || code.isPending,
    error:
      form.formState.errors.root?.message ||
      form.formState.errors.email?.message ||
      mutation.error?.message ||
      code.error?.message,
  };
}
