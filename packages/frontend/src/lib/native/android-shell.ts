'use client';

import type { QueryClient } from '@tanstack/react-query';
import { warmApiConnection } from '@/lib/api/connection-warmth';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { getCapacitorPlugins, type CapacitorListenerHandle } from './capacitor-bridge';

const ROOT_TAB_PATHS = new Set([
  '/',
  '/characters',
  '/chats',
  '/novels',
  '/dramas',
  '/creation',
  '/profile',
]);
const SPLASH_FALLBACK_HIDE_MS = 2_500;
const DOUBLE_BACK_EXIT_WINDOW_MS = 2_000;
const SAFE_PAYMENT_ORDER_ID_RE = /^[A-Za-z0-9_-]{1,200}$/;

export interface AndroidShellBindOptions {
  queryClient: QueryClient;
  navigate: (path: string) => void;
  getPathname: () => string;
  onExitHint: (message: string) => void;
}

/** 解析 mijing://payment-return?order_id=...，仅放行白名单格式的订单号。 */
export function parseAndroidPaymentReturnUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'mijing:' || parsed.hostname !== 'payment-return') return null;
    const orderId = parsed.searchParams.get('order_id');
    if (orderId && SAFE_PAYMENT_ORDER_ID_RE.test(orderId)) {
      return `/profile/recharge/${encodeURIComponent(orderId)}?payment=returned`;
    }
    return '/profile/orders?payment=returned';
  } catch {
    return null;
  }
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
  const rafId = window.requestAnimationFrame(() => hideSplash());
  const fallbackTimer = window.setTimeout(() => hideSplash(), SPLASH_FALLBACK_HIDE_MS);

  // 冷启动预热后端 TLS / HTTP2 连接，降低首个交互请求握手延迟。
  warmApiConnection();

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

  register(
    plugins.App?.addListener?.('appUrlOpen', (event) => {
      if (typeof event.url !== 'string') return;
      const targetPath = parseAndroidPaymentReturnUrl(event.url);
      if (targetPath) options.navigate(targetPath);
    })
  );

  register(
    plugins.App?.addListener?.('appStateChange', (event) => {
      if (event.isActive !== true) return;
      warmApiConnection();
      // 切回前台时主动刷新订单与签到缓存，作为浏览器未自动回跳的双通道兜底。
      void options.queryClient.invalidateQueries({ queryKey: ['payment-order'] });
      void options.queryClient.invalidateQueries({ queryKey: ['payment-orders'] });
      void options.queryClient.invalidateQueries({ queryKey: ['checkin-status'] });
    })
  );

  return () => {
    disposed = true;
    window.cancelAnimationFrame(rafId);
    window.clearTimeout(fallbackTimer);
    for (const handle of handles) {
      void Promise.resolve(handle.remove()).catch(() => undefined);
    }
  };
}
