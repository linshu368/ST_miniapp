'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuthCapabilities, useEmailAuth, useTelegramLogin } from '@/lib/api/auth';
import { finishAuthNavigation, safeAuthReturn } from '@/lib/auth/session';
import { usePageReady } from '@/lib/perf/page-ready';

export type EmailAuthMode = 'login' | 'register' | 'verify-email' | 'forgot' | 'reset';
const COPY: Record<EmailAuthMode, { title: string; button: string; description: string }> = {
  login: { title: '欢迎回到秘境', button: '登录', description: '登录后，继续你的故事。' },
  register: {
    title: '开启你的秘境',
    button: '注册并发送验证码',
    description: '使用邮箱创建独立账号，验证后即可登录。',
  },
  'verify-email': {
    title: '验证邮箱',
    button: '验证邮箱',
    description: '请输入邮件中的验证码，完成邮箱验证。',
  },
  forgot: {
    title: '找回密码',
    button: '发送验证码',
    description: '输入注册邮箱，我们会发送密码重置验证码。',
  },
  reset: {
    title: '设置新密码',
    button: '重置密码',
    description: '验证邮箱并设置新密码，旧登录会话将失效。',
  },
};

function useEmailAuthModel(mode: EmailAuthMode) {
  const params = useSearchParams();
  const mutation = useEmailAuth();
  const telegramLogin = useTelegramLogin();
  const capabilities = useAuthCapabilities();
  usePageReady(`/auth/${mode}`, true, Boolean(capabilities.data));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [notice, setNotice] = useState('');
  const [resendAfter, setResendAfter] = useState(0);
  useEffect(() => {
    if (!resendAfter) return;
    const timer = window.setTimeout(() => setResendAfter(0), Math.max(0, resendAfter - Date.now()));
    return () => window.clearTimeout(timer);
  }, [resendAfter]);
  const target = safeAuthReturn(params.get('returnTo'));
  const href = (next: EmailAuthMode) => `/auth/${next}?returnTo=${encodeURIComponent(target)}`;
  const needsPassword = mode === 'login' || mode === 'register' || mode === 'reset';
  const needsCode = mode === 'verify-email' || mode === 'reset';
  const enabled = capabilities.data?.email === true;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice('');
    try {
      if (mode === 'login') {
        await mutation.mutateAsync({ action: 'login', body: { email, password } });
        setPassword('');
        finishAuthNavigation(target);
      } else if (mode === 'register') {
        await mutation.mutateAsync({ action: 'register', body: { email, password } });
        setPassword('');
        setNotice('如该邮箱可注册，验证码已发送。请检查收件箱及垃圾邮件，然后验证邮箱。');
      } else if (mode === 'verify-email') {
        await mutation.mutateAsync({ action: 'verify', body: { email, token } });
        setToken('');
        setNotice('邮箱验证成功，请使用邮箱和密码登录。');
      } else if (mode === 'forgot') {
        await mutation.mutateAsync({ action: 'recovery/start', body: { email } });
        setNotice('如该邮箱可恢复，验证码已发送。请检查收件箱及垃圾邮件，然后设置新密码。');
      } else {
        await mutation.mutateAsync({
          action: 'recovery/confirm',
          body: { email, token, password },
        });
        setPassword('');
        setToken('');
        setNotice('密码已更新，请重新登录。');
      }
    } catch {
      /* The mutation supplies an actionable, sanitized error. */
    }
  }

  return {
    params,
    mutation,
    telegramLogin,
    capabilities,
    email,
    setEmail,
    password,
    setPassword,
    token,
    setToken,
    notice,
    setNotice,
    resendAfter,
    setResendAfter,
    target,
    href,
    needsPassword,
    needsCode,
    enabled,
    submit,
  };
}

export function EmailAuthScreen({ mode }: { mode: EmailAuthMode }) {
  const model = useEmailAuthModel(mode);
  const {
    params,
    mutation,
    telegramLogin,
    capabilities,
    email,
    setNotice,
    resendAfter,
    setResendAfter,
    target,
    href,
    enabled,
  } = model;

  return (
    <main
      className="flex min-h-dvh items-center justify-center px-4 py-10 sm:px-8"
      data-sentry-mask
    >
      <section className="w-full max-w-md rounded-3xl border border-border bg-card p-6 shadow-xl sm:p-9">
        <div className="mb-8 text-center">
          <Sparkles className="mx-auto mb-4 size-9 text-primary" aria-hidden />
          <h1 className="text-2xl font-semibold">{COPY[mode].title}</h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{COPY[mode].description}</p>
        </div>
        {!enabled ? (
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            {capabilities.isPending
              ? '正在获取登录方式…'
              : capabilities.isError
                ? '暂时无法获取登录方式，请刷新重试。'
                : '邮箱登录暂未开放。'}
          </p>
        ) : null}
        <EmailAuthForm mode={mode} model={model} />
        {mode === 'verify-email' ? (
          <Button
            variant="ghost"
            className="mt-3 w-full"
            disabled={!enabled || mutation.isPending || Date.now() < resendAfter}
            onClick={() => {
              setResendAfter(Date.now() + 60_000);
              void mutation
                .mutateAsync({ action: 'resend', body: { email } })
                .then(() => setNotice('如邮箱可验证，验证码已重发。'))
                .catch(() => {});
            }}
          >
            重发验证码
          </Button>
        ) : null}
        <nav
          aria-label="账号操作"
          className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-3 text-sm text-primary"
        >
          {mode !== 'login' ? (
            <Link href={href('login')}>返回登录</Link>
          ) : (
            <>
              <Link href={href('register')}>注册账号</Link>
              <Link href={href('forgot')}>忘记密码</Link>
            </>
          )}
          {mode === 'register' || mode === 'login' ? (
            <Link href={href('verify-email')}>验证邮箱</Link>
          ) : null}
          {mode === 'forgot' ? <Link href={href('reset')}>已有验证码</Link> : null}
        </nav>
        {mode === 'login' && capabilities.data?.telegram ? (
          <Button
            variant="outline"
            className="mt-5 w-full"
            disabled={telegramLogin.isPending}
            onClick={() => {
              void telegramLogin
                .mutateAsync(target)
                .then(({ authorizationUrl }) => {
                  const url = new URL(authorizationUrl);
                  if (url.origin === 'https://oauth.telegram.org' && url.pathname === '/auth')
                    window.location.assign(url.toString());
                })
                .catch(() => {});
            }}
          >
            {telegramLogin.isPending ? '正在前往 Telegram…' : '使用 Telegram 登录'}
          </Button>
        ) : null}
        {telegramLogin.isError ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {telegramLogin.error.message}
          </p>
        ) : null}
        {params.get('error') === 'telegram_login_failed' ? (
          <p role="alert" className="mt-3 text-sm text-destructive">
            Telegram 登录未完成，请重新发起登录。
          </p>
        ) : null}
      </section>
    </main>
  );
}

function EmailAuthForm({
  mode,
  model,
}: {
  mode: EmailAuthMode;
  model: ReturnType<typeof useEmailAuthModel>;
}) {
  const {
    submit,
    email,
    setEmail,
    mutation,
    needsCode,
    token,
    setToken,
    needsPassword,
    password,
    setPassword,
    notice,
    enabled,
  } = model;
  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-5">
      <div className="space-y-2">
        <label htmlFor="auth-email" className="text-sm">
          邮箱
        </label>
        <Input
          id="auth-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
          disabled={mutation.isPending}
        />
      </div>
      {needsCode ? (
        <div className="space-y-2">
          <label htmlFor="auth-code" className="text-sm">
            邮件验证码
          </label>
          <Input
            id="auth-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            pattern="[0-9]{6,10}"
            maxLength={10}
            value={token}
            onChange={(event) => setToken(event.target.value)}
            disabled={mutation.isPending}
          />
        </div>
      ) : null}
      {needsPassword ? (
        <div className="space-y-2">
          <label htmlFor="auth-password" className="text-sm">
            {mode === 'reset' ? '新密码' : '密码'}
          </label>
          <Input
            id="auth-password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={10}
            maxLength={128}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="10–128 位密码"
            disabled={mutation.isPending}
          />
        </div>
      ) : null}
      {mutation.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {mutation.error.message}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm leading-6 text-primary">
          {notice}
        </p>
      ) : null}
      <Button type="submit" className="w-full" disabled={!enabled || mutation.isPending}>
        {mutation.isPending ? '正在处理…' : COPY[mode].button}
      </Button>
    </form>
  );
}
