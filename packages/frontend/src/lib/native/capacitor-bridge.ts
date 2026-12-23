/**
 * 通过运行时 `window.Capacitor?.Plugins` 安全调用原生插件，
 * 避免向 Next.js Mini App 与普通 Web SPA 打包引入 @capacitor/* 依赖。
 */

export interface CapacitorListenerHandle {
  remove: () => Promise<void> | void;
}

export interface CapacitorAppPlugin {
  getInfo?: () => Promise<{ version?: string; build?: string }>;
  getLaunchUrl?: () => Promise<{ url?: string } | undefined>;
  exitApp?: () => Promise<void> | void;
  addListener?: (
    eventName: string,
    listenerFunc: (event: Record<string, unknown>) => void
  ) => Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
}

export interface CapacitorBrowserPlugin {
  open?: (options: {
    url: string;
    presentationStyle?: 'fullscreen' | 'popover' | string;
    toolbarColor?: string;
  }) => Promise<void>;
  close?: () => Promise<void>;
  addListener?: (
    eventName: 'browserFinished' | 'browserPageLoaded' | string,
    listenerFunc: () => void
  ) => Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
}

export interface CapacitorAndroidPaymentResult {
  status: 'launched_app' | 'returned' | 'closed' | 'replaced';
  scheme?: string;
  orderId?: string;
}

export interface CapacitorAndroidPaymentPlugin {
  openPayment?: (options: {
    url: string;
    orderId?: string;
  }) => Promise<CapacitorAndroidPaymentResult>;
  closePayment?: () => Promise<void>;
}

export interface CapacitorAndroidTelegramAuthResult {
  status: 'completed' | 'error' | 'closed' | 'use_email' | 'fallback_browser' | 'replaced';
  launchedTelegram?: boolean;
}

export interface CapacitorAndroidTelegramAuthPlugin {
  openAuth?: (options: { url: string }) => Promise<CapacitorAndroidTelegramAuthResult>;
  closeAuth?: () => Promise<void>;
}

export interface CapacitorSplashScreenPlugin {
  hide?: (options?: { fadeOutDuration?: number }) => Promise<void>;
}

export interface CapacitorFilesystemPlugin {
  writeFile?: (options: {
    path: string;
    data: string;
    directory?: string;
    recursive?: boolean;
  }) => Promise<{ uri?: string }>;
}

export interface CapacitorUpdaterBundleInfo {
  id: string;
  version: string;
}

export interface CapacitorUpdaterPlugin {
  notifyAppReady?: () => Promise<void>;
  current?: () => Promise<{ bundle?: { id?: string; version?: string }; native?: string }>;
  download?: (options: {
    url: string;
    version: string;
    checksum?: string;
  }) => Promise<CapacitorUpdaterBundleInfo>;
  set?: (options: { id: string }) => Promise<void>;
  reload?: () => Promise<void>;
  addListener?: (
    eventName: string,
    listenerFunc: (event: Record<string, unknown>) => void
  ) => Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
}

interface CapacitorPluginsMap {
  App?: CapacitorAppPlugin;
  AndroidPayment?: CapacitorAndroidPaymentPlugin;
  AndroidTelegramAuth?: CapacitorAndroidTelegramAuthPlugin;
  Browser?: CapacitorBrowserPlugin;
  SplashScreen?: CapacitorSplashScreenPlugin;
  Filesystem?: CapacitorFilesystemPlugin;
  CapacitorUpdater?: CapacitorUpdaterPlugin;
}

interface CapacitorWindow {
  Capacitor?: {
    Plugins?: CapacitorPluginsMap;
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
}

export function getCapacitorPlugins(): CapacitorPluginsMap {
  if (typeof window === 'undefined') return {};
  return (window as unknown as CapacitorWindow).Capacitor?.Plugins ?? {};
}

/**
 * Android 应用内直拉支付：优先经原生 AndroidPaymentPlugin 在 App 内加载收银台并直接唤起支付宝，
 * 不跳出系统浏览器；旧版壳未注册该插件时安全降级到外部浏览器。
 */
export async function openAndroidInAppPayment(
  url: string,
  orderId?: string
): Promise<'launched_app' | 'returned' | 'closed' | 'fallback_browser' | 'invalid'> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return 'invalid';
  } catch {
    return 'invalid';
  }
  const paymentPlugin = getCapacitorPlugins().AndroidPayment;
  if (paymentPlugin?.openPayment) {
    try {
      const result = await paymentPlugin.openPayment({ url, orderId });
      if (result?.status === 'returned' && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('st_android_payment_returned'));
      }
      if (result?.status === 'launched_app' || result?.status === 'returned') {
        return result.status;
      }
      // 支付弹层盖在 WebView 上，页面 visibility 不变；订单页靠这个事件得知用户从收银台退回来了。
      if (result?.status === 'closed' && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('st_android_payment_closed'));
      }
      return 'closed';
    } catch {
      // 原生桥异常时降级到外部浏览器，避免卡死支付。
    }
  }
  const opened = await openAndroidExternalUrl(url);
  return opened ? 'fallback_browser' : 'invalid';
}

export async function closeAndroidInAppPayment(): Promise<void> {
  try {
    await getCapacitorPlugins().AndroidPayment?.closePayment?.();
  } catch {
    /* ignore */
  }
}

export type AndroidInAppTelegramAuthOutcome =
  | {
      status: 'completed' | 'error' | 'closed' | 'use_email' | 'fallback_browser' | 'replaced';
      launchedTelegram: boolean;
    }
  | { status: 'invalid'; launchedTelegram: false };

export function hasAndroidInAppTelegramAuth(): boolean {
  return Boolean(getCapacitorPlugins().AndroidTelegramAuth?.openAuth);
}

/**
 * Android 应用内 Telegram OIDC 授权：
 * 优先使用原生 AndroidTelegramAuthPlugin 弹窗 WebView（支持 ERR_NETWORK_CHANGED 自动重试、
 * 拉起 Telegram 后保活轮询及随时一键返回邮箱登录）；老 APK 未注册插件或用户主动切外部浏览器时
 * 无缝降级到 @capacitor/browser。
 */
export async function openAndroidInAppTelegramAuth(
  url: string
): Promise<AndroidInAppTelegramAuthOutcome> {
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/api/auth/telegram/bridge' ||
      !parsed.search
    ) {
      return { status: 'invalid', launchedTelegram: false };
    }
  } catch {
    return { status: 'invalid', launchedTelegram: false };
  }

  const authPlugin = getCapacitorPlugins().AndroidTelegramAuth;
  if (authPlugin?.openAuth) {
    try {
      const result = await authPlugin.openAuth({ url });
      const launchedTelegram = Boolean(result?.launchedTelegram);
      if (result?.status === 'fallback_browser') {
        const opened = await openAndroidExternalUrl(url);
        return opened
          ? { status: 'fallback_browser', launchedTelegram }
          : { status: 'invalid', launchedTelegram: false };
      }
      if (
        result?.status === 'completed' ||
        result?.status === 'error' ||
        result?.status === 'use_email' ||
        result?.status === 'replaced' ||
        result?.status === 'closed'
      ) {
        return { status: result.status, launchedTelegram };
      }
      return { status: 'closed', launchedTelegram };
    } catch {
      // 原生桥异常时安全降级外部浏览器，避免卡死登录。
    }
  }

  const opened = await openAndroidExternalUrl(url);
  return opened
    ? { status: 'fallback_browser', launchedTelegram: false }
    : { status: 'invalid', launchedTelegram: false };
}

export async function closeAndroidInAppTelegramAuth(): Promise<void> {
  try {
    await getCapacitorPlugins().AndroidTelegramAuth?.closeAuth?.();
  } catch {
    /* ignore */
  }
}

/** 尝试关闭 @capacitor/browser 打开的 Chrome Custom Tabs（部分机型为空实现，安全吞掉异常）。 */
export async function closeCapacitorBrowser(): Promise<void> {
  try {
    await getCapacitorPlugins().Browser?.close?.();
  } catch {
    /* ignore */
  }
}

/** 仅允许打开 https: 外链；优先经 @capacitor/browser（Chrome Custom Tabs / 系统浏览器）打开。 */
export async function openAndroidExternalUrl(url: string): Promise<boolean> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
  } catch {
    return false;
  }
  const browser = getCapacitorPlugins().Browser;
  if (browser?.open) {
    try {
      await browser.open({ url, presentationStyle: 'fullscreen' });
      return true;
    } catch {
      // Custom Tabs 不可用时降级到系统默认浏览器
    }
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

/** 将 base64 图片保存到 Android 外部存储 Downloads/秘境 目录。 */
export async function saveImageToAndroidDownloads(
  fileName: string,
  base64Data: string
): Promise<string | null> {
  const fs = getCapacitorPlugins().Filesystem;
  if (!fs?.writeFile) return null;
  const safeName =
    fileName.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || `mijing_${Date.now()}.png`;
  const path = `Download/秘境/${safeName}`;
  try {
    const result = await fs.writeFile({
      path,
      data: base64Data,
      directory: 'EXTERNAL_STORAGE',
      recursive: true,
    });
    return result.uri ?? path;
  } catch {
    return null;
  }
}
