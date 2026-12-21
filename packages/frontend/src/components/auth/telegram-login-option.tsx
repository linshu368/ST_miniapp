'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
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
  const [hintOpen, setHintOpen] = useState(false);

  if (!capabilities.data?.telegram) return null;

  const start = async () => {
    if (telegramLogin.isPending) return;
    setHintOpen(false);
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
        onClick={() => setHintOpen(true)}
      >
        {telegramLogin.isPending ? '正在前往 Telegram…' : '使用 Telegram 登录'}
      </Button>
      <Dialog open={hintOpen} onOpenChange={setHintOpen}>
        <DialogContent
          showCloseButton={false}
          className="w-[calc(100%-3rem)] max-w-sm gap-0 rounded-3xl p-6"
        >
          <DialogTitle className="text-center text-lg font-bold">用 Telegram 登录</DialogTitle>
          <DialogDescription className="sr-only">
            登录前需要先打开 Telegram 网络环境
          </DialogDescription>
          <ol className="mt-4 space-y-3 text-sm leading-relaxed">
            {[
              '打开你的 Telegram 网络环境（VPN / 加速器）',
              '点「前往登录」，在 Telegram 里确认',
              '登录成功后可关掉 VPN，APP 正常使用',
            ].map((text, index) => (
              <li key={text} className="flex gap-2.5">
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                  {index + 1}
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ol>
          <Button
            type="button"
            className="mt-5 h-12 w-full rounded-full text-sm font-semibold"
            onClick={() => void start()}
          >
            前往登录
          </Button>
          <button
            type="button"
            className="mt-3 text-center text-[13px] text-muted-foreground"
            onClick={() => setHintOpen(false)}
          >
            改用邮箱登录
          </button>
        </DialogContent>
      </Dialog>
      {error ? (
        <p role="alert" className="mt-2.5 text-center text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
