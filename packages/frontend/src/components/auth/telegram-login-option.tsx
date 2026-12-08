'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ApiClientError } from '@/lib/api/client';
import { useAuthCapabilities, useTelegramLogin } from '@/lib/api/auth';

/**
 * Web 端 Telegram OIDC 登录入口：仅在后端 client-policy 开放 telegram 登录能力时显示。
 * 复用 /api/auth/telegram/start，并校验跳转目标严格为 https://oauth.telegram.org/auth。
 */
export function TelegramLoginOption({ returnTo }: { returnTo: string }) {
  const capabilities = useAuthCapabilities();
  const telegramLogin = useTelegramLogin();
  const [error, setError] = useState('');

  if (!capabilities.data?.telegram) return null;

  const start = async () => {
    if (telegramLogin.isPending) return;
    setError('');
    try {
      const { authorizationUrl } = await telegramLogin.mutateAsync(returnTo);
      const url = new URL(authorizationUrl);
      if (url.origin !== 'https://oauth.telegram.org' || url.pathname !== '/auth') {
        setError('Telegram 登录地址无效，请稍后再试');
        return;
      }
      window.location.assign(url.toString());
    } catch (err) {
      setError(
        err instanceof ApiClientError && err.message
          ? err.message
          : '暂时无法前往 Telegram，请稍后再试'
      );
    }
  };

  return (
    <div className="mt-4">
      <div className="mb-3 flex items-center gap-3 text-[12px] text-muted-foreground">
        <span className="h-px flex-1 bg-border" aria-hidden />
        <span>或</span>
        <span className="h-px flex-1 bg-border" aria-hidden />
      </div>
      <Button
        type="button"
        variant="outline"
        className="h-[48px] w-full rounded-full text-sm font-semibold"
        disabled={telegramLogin.isPending}
        onClick={() => void start()}
      >
        {telegramLogin.isPending ? '正在前往 Telegram…' : '使用 Telegram 登录'}
      </Button>
      {error ? (
        <p role="alert" className="mt-2.5 text-center text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
