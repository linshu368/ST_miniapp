'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ApiClientError } from '@/lib/api/client';
import { useAuthCapabilities, useTelegramLogin } from '@/lib/api/auth';
import {
  ANDROID_AUTH_RETURN_EVENT,
  clearPendingTelegramHandoff,
  exchangePendingTelegramHandoff,
  savePendingTelegramHandoff,
} from '@/lib/auth/telegram-handoff';
import { openAndroidExternalUrl } from '@/lib/native/capacitor-bridge';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';

const PENDING_RETRY_DELAYS_MS = [1_200, 2_000, 3_000] as const;

interface ActiveAndroidHandoff {
  handoffId: string;
  bridgeUrl: string;
  returnTo: string;
}

function validateAndroidBridgeUrl(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.pathname !== '/api/auth/telegram/bridge'
    ) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function TelegramHandoffWaitingContent({
  checking,
  error,
  onContinue,
  onReopen,
  onCancel,
}: {
  checking: boolean;
  error: string;
  onContinue: () => void;
  onReopen: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <DialogTitle className="text-center text-lg font-bold">等待 Telegram 授权</DialogTitle>
      <DialogDescription className="mt-3 text-center text-sm leading-relaxed text-muted-foreground">
        在浏览器和 Telegram 确认授权后，关闭浏览器或直接切回秘境 APP，这里会自动完成登录。
      </DialogDescription>
      {error ? (
        <p role="alert" className="mt-3 text-center text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        className="mt-5 h-12 w-full rounded-full text-sm font-semibold"
        disabled={checking}
        onClick={onContinue}
      >
        {checking ? '正在确认登录状态…' : '我已完成授权，继续登录'}
      </Button>
      <div className="mt-3 flex items-center justify-center gap-5 text-[13px] text-muted-foreground">
        <button type="button" onClick={onReopen}>
          重新打开浏览器
        </button>
        <button type="button" onClick={onCancel}>
          取消
        </button>
      </div>
    </>
  );
}

function TelegramLoginHintContent({
  isAndroid,
  pending,
  onStart,
  onUseEmail,
}: {
  isAndroid: boolean;
  pending: boolean;
  onStart: () => void;
  onUseEmail: () => void;
}) {
  const steps = isAndroid
    ? [
        '打开你的 Telegram 网络环境（VPN / 加速器）',
        '点「前往登录」，在浏览器和 Telegram 里确认授权后切回秘境 APP',
        '登录成功后可关掉 VPN，APP 正常使用',
      ]
    : [
        '打开你的 Telegram 网络环境（VPN / 加速器）',
        '点「前往登录」，在 Telegram 里确认',
        '登录成功后可关掉 VPN，APP 正常使用',
      ];
  return (
    <>
      <DialogTitle className="text-center text-lg font-bold">用 Telegram 登录</DialogTitle>
      <DialogDescription className="sr-only">登录前需要先打开 Telegram 网络环境</DialogDescription>
      <ol className="mt-4 space-y-3 text-sm leading-relaxed">
        {steps.map((text, index) => (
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
        disabled={pending}
        onClick={onStart}
      >
        {pending ? '正在前往 Telegram…' : '前往登录'}
      </Button>
      <button
        type="button"
        className="mt-3 text-center text-[13px] text-muted-foreground"
        onClick={onUseEmail}
      >
        改用邮箱登录
      </button>
    </>
  );
}

function useAndroidTelegramHandoff(
  setError: (message: string) => void,
  setHintOpen: (open: boolean) => void
) {
  const [handoff, setHandoff] = useState<ActiveAndroidHandoff | null>(null);
  const [checking, setChecking] = useState(false);
  const retryTimerRef = useRef<number | null>(null);

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  const checkHandoff = useCallback(
    async (active: ActiveAndroidHandoff, attempt = 0, manual = false) => {
      clearRetryTimer();
      setChecking(true);
      if (manual) setError('');
      const outcome = await exchangePendingTelegramHandoff({
        handoffId: active.handoffId,
        returnTo: active.returnTo,
      });
      setChecking(false);
      if (outcome.status === 'completed') return;
      if (outcome.status === 'expired') {
        setHandoff(null);
        setHintOpen(false);
        setError(outcome.message);
        return;
      }
      if (outcome.status === 'error') {
        setError(outcome.message);
        return;
      }
      if (outcome.status === 'pending') {
        if (attempt < PENDING_RETRY_DELAYS_MS.length && !manual) {
          const delay = PENDING_RETRY_DELAYS_MS[attempt]!;
          retryTimerRef.current = window.setTimeout(() => {
            void checkHandoff(active, attempt + 1, false);
          }, delay);
        } else if (manual) {
          setError('还没收到 Telegram 授权确认，请先在浏览器与 Telegram 中确认后再点一次');
        }
      }
    },
    [clearRetryTimer, setError, setHintOpen]
  );

  useEffect(() => {
    if (!handoff) return clearRetryTimer;
    const onReturned = () => {
      void checkHandoff(handoff, 0, false);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') onReturned();
    };
    window.addEventListener(ANDROID_AUTH_RETURN_EVENT, onReturned);
    window.addEventListener('focus', onReturned);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearRetryTimer();
      window.removeEventListener(ANDROID_AUTH_RETURN_EVENT, onReturned);
      window.removeEventListener('focus', onReturned);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [handoff, checkHandoff, clearRetryTimer]);

  const cancelHandoff = useCallback(() => {
    clearRetryTimer();
    clearPendingTelegramHandoff();
    setHandoff(null);
    setHintOpen(false);
    setError('');
  }, [clearRetryTimer, setError, setHintOpen]);

  return { handoff, setHandoff, checking, checkHandoff, cancelHandoff, clearRetryTimer };
}

/**
 * Web / Android 端 Telegram OIDC 登录入口：
 * - Web 端复用 /api/auth/telegram/start（redirect 模式），校验跳转目标严格为 https://oauth.telegram.org/auth；
 * - Android 原生壳走 handoff 模式：经 @capacitor/browser 打开回调同源 /bridge，切回 APP 后自动换票写入会话。
 */
export function TelegramLoginOption({ returnTo }: { returnTo: string }) {
  const capabilities = useAuthCapabilities();
  const telegramLogin = useTelegramLogin();
  const [error, setError] = useState('');
  const [hintOpen, setHintOpen] = useState(false);
  const isAndroid = isAndroidNativeHost();
  const { handoff, setHandoff, checking, checkHandoff, cancelHandoff, clearRetryTimer } =
    useAndroidTelegramHandoff(setError, setHintOpen);

  if (!capabilities.data?.telegram) return null;

  const start = async () => {
    if (telegramLogin.isPending) return;
    setError('');
    try {
      if (isAndroid) {
        const data = await telegramLogin.mutateAsync({ returnTo, mode: 'handoff' });
        const url = validateAndroidBridgeUrl(data.authorizationUrl);
        if (!url || !data.handoffId) {
          setError('Telegram 登录地址无效，请稍后再试');
          return;
        }
        const active: ActiveAndroidHandoff = {
          handoffId: data.handoffId,
          bridgeUrl: url.toString(),
          returnTo,
        };
        savePendingTelegramHandoff({ handoffId: active.handoffId, returnTo });
        setHandoff(active);
        const opened = await openAndroidExternalUrl(active.bridgeUrl);
        if (!opened) {
          clearPendingTelegramHandoff();
          setHandoff(null);
          setError('无法打开浏览器完成 Telegram 登录，请稍后再试');
        }
        return;
      }

      setHintOpen(false);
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
      <Dialog
        open={hintOpen}
        onOpenChange={(next) => {
          setHintOpen(next);
          if (!next && handoff) clearRetryTimer();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="w-[calc(100%-3rem)] max-w-sm gap-0 rounded-3xl p-6"
        >
          {handoff ? (
            <TelegramHandoffWaitingContent
              checking={checking}
              error={error}
              onContinue={() => void checkHandoff(handoff, 0, true)}
              onReopen={() => void openAndroidExternalUrl(handoff.bridgeUrl)}
              onCancel={cancelHandoff}
            />
          ) : (
            <TelegramLoginHintContent
              isAndroid={isAndroid}
              pending={telegramLogin.isPending}
              onStart={() => void start()}
              onUseEmail={() => setHintOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
      {error && !hintOpen ? (
        <p role="alert" className="mt-2.5 text-center text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
