'use client';

import type { QueryClient } from '@tanstack/react-query';
import { warmApiConnection } from '@/lib/api/connection-warmth';
import { paymentKeys } from '@/lib/api/payment';
import { vipKeys } from '@/lib/api/vip';
import {
  closeCapacitorPaymentBrowser,
  parseAndroidPaymentReturn,
} from '@/lib/payment/capacitor-host';
import {
  ANDROID_AUTH_RETURN_EVENT,
  exchangePendingTelegramHandoff,
  parseAndroidAuthReturn,
  readPendingTelegramHandoff,
} from '@/lib/auth/telegram-handoff';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import {
  closeAndroidInAppTelegramAuth,
  closeCapacitorBrowser,
  getCapacitorPlugins,
  type CapacitorListenerHandle,
} from './capacitor-bridge';

const ROOT_TAB_PATHS = new Set(['/', '/characters', '/chats', '/novels', '/creation', '/profile']);
const SPLASH_FALLBACK_HIDE_MS = 2_500;
const DOUBLE_BACK_EXIT_WINDOW_MS = 2_000;

let lastHandledLaunchUrl: string | null = null;

export interface AndroidShellBindOptions {
  queryClient: QueryClient;
  navigate: (path: string) => void;
  getPathname: () => string;
  onExitHint: (message: string) => void;
}

/** 解析 mijing://payment-return?order_id=...，仅放行白名单格式的订单号并保留原页面 returnTo。 */
export function parseAndroidPaymentReturnUrl(rawUrl: string): string | null {
  return parseAndroidPaymentReturn(rawUrl)?.targetPath ?? null;
}

function refreshPaymentQueries(queryClient: QueryClient, orderId?: string | null): void {
  void queryClient.invalidateQueries({ queryKey: paymentKeys.orders() });
  if (orderId) {
    void queryClient.invalidateQueries({ queryKey: paymentKeys.order(orderId) });
  }
  void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
  void queryClient.invalidateQueries({ queryKey: paymentKeys.checkin() });
  void queryClient.invalidateQueries({ queryKey: vipKeys.status });
}

function notifyPendingTelegramHandoff(): void {
  if (!readPendingTelegramHandoff()) return;
  window.dispatchEvent(new Event(ANDROID_AUTH_RETURN_EVENT));
  // single-flight 换票：即使后台进程被杀重启到非登录页也能自动完成登录。
  void exchangePendingTelegramHandoff();
}

function handleAndroidOpenUrl(rawUrl: string, options: AndroidShellBindOptions): void {
  const authReturn = parseAndroidAuthReturn(rawUrl);
  if (authReturn) {
    void closeAndroidInAppTelegramAuth();
    void closeCapacitorBrowser();
    if (authReturn.status === 'ok') {
      notifyPendingTelegramHandoff();
    } else {
      window.dispatchEvent(new Event(ANDROID_AUTH_RETURN_EVENT));
    }
    return;
  }
  const parsed = parseAndroidPaymentReturn(rawUrl);
  if (!parsed) return;
  void closeCapacitorPaymentBrowser();
  refreshPaymentQueries(options.queryClient, parsed.orderId);
  // 若主界面已在同一订单页，保留原 query（含 payment_started 与 returnTo），不覆写历史栈。
  const targetPathname = parsed.targetPath.split('?')[0];
  if (options.getPathname() !== targetPathname) {
    options.navigate(parsed.targetPath);
  }
}

/**
 * 绑定 Android 原生壳生命周期：SplashScreen 收起、TLS 预热、物理返回键、
 * 支付与 Telegram 登录 Deep Link 回跳、以及切回前台刷新订单/自动完成登录换票。
 */
export function bindAndroidShellLifecycle(options: AndroidShellBindOptions): () => void {
  if (!isAndroidNativeHost()) return () => undefined;

  const plugins = getCapacitorPlugins();
  let disposed = false;
  let splashHidden = false;
  let lastBackPressedAt = 0;
  const handles: CapacitorListenerHandle[] = [];

  const hideSplash = () => {
    if (splashHidden) return;
    splashHidden = true;
    void plugins.SplashScreen?.hide?.({ fadeOutDuration: 150 })?.catch(() => undefined);
  };

  // 首屏帧挂载完成即收起暗色启动屏，并保留 2500ms 兜底防永久遮挡。
  const rafId = window.requestAnimationFrame(() => hideSplash());
  const fallbackTimer = window.setTimeout(() => hideSplash(), SPLASH_FALLBACK_HIDE_MS);

  const register = (
    maybeHandle: Promise<CapacitorListenerHandle> | CapacitorListenerHandle | undefined
  ) => {
    if (!maybeHandle) return;
    void Promise.resolve(maybeHandle)
      .then((handle) => {
        if (disposed) void handle.remove();
        else handles.push(handle);
      })
      .catch(() => undefined);
  };

  register(
    plugins.App?.addListener?.('backButton', () => {
      const currentPath = options.getPathname();
      if (!ROOT_TAB_PATHS.has(currentPath) && window.history.length > 1) {
        window.history.back();
        return;
      }
      const now = Date.now();
      if (now - lastBackPressedAt <= DOUBLE_BACK_EXIT_WINDOW_MS) {
        void plugins.App?.exitApp?.();
        return;
      }
      lastBackPressedAt = now;
      options.onExitHint('再按一次退出秘境');
    })
  );

  register(
    plugins.App?.addListener?.('appUrlOpen', (event) => {
      if (typeof event.url === 'string') handleAndroidOpenUrl(event.url, options);
    })
  );

  void Promise.resolve(plugins.App?.getLaunchUrl?.())
    .then((launch) => {
      if (disposed || !launch?.url || launch.url === lastHandledLaunchUrl) return;
      lastHandledLaunchUrl = launch.url;
      handleAndroidOpenUrl(launch.url, options);
    })
    .catch(() => undefined);

  notifyPendingTelegramHandoff();

  register(
    plugins.App?.addListener?.('appStateChange', (event) => {
      if (event.isActive !== true) return;
      warmApiConnection();
      refreshPaymentQueries(options.queryClient);
      notifyPendingTelegramHandoff();
      window.dispatchEvent(new Event('st_app_resumed'));
    })
  );

  register(
    plugins.Browser?.addListener?.('browserFinished', () => {
      refreshPaymentQueries(options.queryClient);
      notifyPendingTelegramHandoff();
    })
  );

  const onInAppPaymentReturned = () => {
    refreshPaymentQueries(options.queryClient);
  };
  window.addEventListener('st_android_payment_returned', onInAppPaymentReturned);
  window.addEventListener('st_android_payment_closed', onInAppPaymentReturned);

  return () => {
    disposed = true;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(fallbackTimer);
    window.removeEventListener('st_android_payment_returned', onInAppPaymentReturned);
    window.removeEventListener('st_android_payment_closed', onInAppPaymentReturned);
    for (const handle of handles) {
      void Promise.resolve(handle.remove()).catch(() => undefined);
    }
  };
}
