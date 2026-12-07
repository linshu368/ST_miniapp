'use client';

import { useSearchParams } from 'next/navigation';
import { safeAuthReturn } from '@/lib/auth/session';
import { usePageReady } from '@/lib/perf/page-ready';
import { EmailSigninForm } from './email-signin-form';

/** 直接打开 /auth/* 时的整页登录（和抽屉同一个表单）。 */
export function EmailSigninScreen({ route }: { route: string }) {
  const params = useSearchParams();
  usePageReady(route, true);
  const telegramFailed = params.get('error') === 'telegram_login_failed';
  return (
    <main className="flex min-h-dvh items-start justify-center px-5 pt-[18vh]">
      <section className="w-full max-w-sm">
        <h1 className="text-xl font-bold tracking-[0.02em]">登录 / 注册</h1>
        <EmailSigninForm returnTo={safeAuthReturn(params.get('returnTo'))} />
        {telegramFailed ? (
          <p role="alert" className="mt-3 text-center text-[13px] text-destructive">
            Telegram 登录未完成，请重新发起登录。
          </p>
        ) : null}
      </section>
    </main>
  );
}
