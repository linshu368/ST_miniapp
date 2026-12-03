'use client';

import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useTelegramLogin } from '@/lib/api/auth';
import { useEmailAuthModel, type EmailAuthMode } from './email-auth-model';

export type { EmailAuthMode } from './email-auth-model';
const COPY = {
  login: { title: '欢迎回到秘境', button: '登录', description: '登录后，继续你的故事。' },
  register: {
    title: '开启你的秘境',
    button: '注册账号',
    description: '填写邮箱、密码和邮件验证码，即可完成注册。',
  },
  forgot: {
    title: '找回密码',
    button: '修改密码',
    description: '填写邮箱、新密码和邮件验证码，即可修改密码。',
  },
};

export function EmailAuthScreen({ mode }: { mode: EmailAuthMode }) {
  const model = useEmailAuthModel(mode);
  const telegramLogin = useTelegramLogin();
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
        {!model.enabled ? (
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            {model.capabilities.isPending
              ? '正在获取登录方式…'
              : model.capabilities.isError
                ? '暂时无法获取登录方式，请刷新重试。'
                : '邮箱登录暂未开放。'}
          </p>
        ) : null}
        <EmailAuthForm mode={mode} model={model} />
        <nav
          aria-label="账号操作"
          className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-3 text-sm text-primary"
        >
          {mode !== 'login' ? (
            <Link href={model.href('login')}>返回登录</Link>
          ) : (
            <>
              <Link href={model.href('register')}>注册账号</Link>
              <Link href={model.href('forgot')}>忘记密码</Link>
            </>
          )}
          {mode === 'register' ? <Link href={model.href('forgot')}>忘记密码</Link> : null}
        </nav>
        {mode === 'login' && model.capabilities.data?.telegram ? (
          <Button
            variant="outline"
            className="mt-5 w-full"
            disabled={telegramLogin.isPending}
            onClick={() => {
              void telegramLogin
                .mutateAsync(model.target)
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
        {model.params.get('error') === 'telegram_login_failed' ? (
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
  const { form, busy, completed, enabled } = model;
  const disabled = busy || completed;
  return (
    <form onSubmit={(event) => void model.submit(event)} className="space-y-5">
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
          {...form.register('email')}
          placeholder="you@example.com"
          disabled={disabled}
        />
      </div>
      <div className="space-y-2">
        <label htmlFor="auth-password" className="text-sm">
          {mode === 'forgot' ? '新密码' : '密码'}
        </label>
        <Input
          id="auth-password"
          type="password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          minLength={10}
          maxLength={128}
          {...form.register('password')}
          placeholder="10–128 位密码"
          disabled={disabled}
        />
      </div>
      {mode !== 'login' ? (
        <div className="space-y-2">
          <label htmlFor="auth-code" className="text-sm">
            邮箱验证码
          </label>
          <div className="flex gap-2">
            <Input
              id="auth-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="[0-9]{6,10}"
              maxLength={10}
              {...form.register('token')}
              className="min-w-0 flex-1"
              disabled={disabled}
            />
            <Button
              type="button"
              variant="outline"
              className="shrink-0 px-3"
              disabled={!enabled || disabled || model.seconds > 0}
              onClick={() => void model.sendCode()}
            >
              {model.code.isPending
                ? '发送中…'
                : model.seconds > 0
                  ? `${model.seconds}s 后重发`
                  : '获取验证码'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">验证码每 60 秒可发送一次。</p>
        </div>
      ) : null}
      {model.error ? (
        <p role="alert" className="text-sm text-destructive">
          {model.error}
        </p>
      ) : null}
      {model.notice ? (
        <p role="status" className="text-sm leading-6 text-primary">
          {model.notice}
        </p>
      ) : null}
      {!completed ? (
        <Button type="submit" className="w-full" disabled={!enabled || busy}>
          {model.mutation.isPending ? '正在处理…' : COPY[mode].button}
        </Button>
      ) : null}
    </form>
  );
}
