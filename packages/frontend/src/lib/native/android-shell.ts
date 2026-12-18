'use client';

import type { QueryClient } from '@tanstack/react-query';
import { warmApiConnection } from '@/lib/api/connection-warmth';
import { paymentKeys } from '@/lib/api/payment';
import { vipKeys } from '@/lib/api/vip';
import {
  closeCapacitorPaymentBrowser,
  parseAndroidPaymentReturn,
} from '@/lib/payment/capacitor-host';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { getCapacitorPlugins, type CapacitorListenerHandle } from './capacitor-bridge';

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

/**
 * 绑定 Android 原生壳生命周期：SplashScreen 收起、TLS 预热、物理返回键、
 * 支付 Deep Link 回跳与切回前台刷新待支付订单/签到状态。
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
  // AndroidShellHost 挂载在 ProductAuthGate 之后，冷启时 /api/auth/session 已完成 TLS 建连，
  // 因此不再于冷启挂载时重复发 /health，仅在 appStateChange 切回前台时预热连接。
  const rafId = window.requestAnimationFrame(() => hideSplash());
  const fallbackTimer = window.setTimeout(() => hideSplash(), SPLASH_FALLBACK_HIDE_MS);

  const register = (
    maybeHandle: Promise<CapacitorListenerHandle> | CapacitorListenerHandle | undefined
  ) => {
    if (!maybeHandle) return;
    void Promise.resolve(maybeHandle)
      .then((handle) => {
        if (disposed) {
          void handle.remove();
        } else {
          handles.push(handle);
        }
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

  const handlePaymentReturnUrl = (rawUrl: string) => {
    const parsed = parseAndroidPaymentReturn(rawUrl);
    if (!parsed) return;
    void closeCapacitorPaymentBrowser();
    refreshPaymentQueries(options.queryClient, parsed.orderId);
    // 若主界面已在同一订单页，保留原 query（含 payment_started 与 returnTo），不覆写历史栈。
    const targetPathname = parsed.targetPath.split('?')[0];
    if (options.getPathname() !== targetPathname) {
      options.navigate(parsed.targetPath);
    }
  };

  register(
    plugins.App?.addListener?.('appUrlOpen', (event) => {
      if (typeof event.url !== 'string') return;
      handlePaymentReturnUrl(event.url);
    })
  );

  // 冷启动兜底：进程在支付期间被系统回收后由 mijing://payment-return 重新拉起时补处理启动 URL。
  void Promise.resolve(plugins.App?.getLaunchUrl?.())
    .then((launch) => {
      if (disposed || !launch?.url || launch.url === lastHandledLaunchUrl) return;
      lastHandledLaunchUrl = launch.url;
      handlePaymentReturnUrl(launch.url);
    })
    .catch(() => undefined);

  register(
    plugins.App?.addListener?.('appStateChange', (event) => {
      if (event.isActive !== true) return;
      warmApiConnection();
      // 从支付宝/微信切回前台时立即刷新订单、钱包、VIP 与签到缓存。
      refreshPaymentQueries(options.queryClient);
    })
  );

  register(
    plugins.Browser?.addListener?.('browserFinished', () => {
      // 用户手动关闭 Chrome Custom Tabs 返回 WebView 时立即查单与刷新余额。
      refreshPaymentQueries(options.queryClient);
    })
  );

  const onInAppPaymentReturned = () => {
    refreshPaymentQueries(options.queryClient);
  };
  window.addEventListener('st_android_payment_returned', onInAppPaymentReturned);

  return () => {
    disposed = true;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(fallbackTimer);
    window.removeEventListener('st_android_payment_returned', onInAppPaymentReturned);
    for (const handle of handles) {
      void Promise.resolve(handle.remove()).catch(() => undefined);
    }
  };
}
