/**
 * 通过运行时 `window.Capacitor?.Plugins` 安全调用原生插件，
 * 避免向 Next.js Mini App 与普通 Web SPA 打包引入 @capacitor/* 依赖。
 */

export interface CapacitorListenerHandle {
  remove: () => Promise<void> | void;
}

export interface CapacitorAppPlugin {
  getInfo?: () => Promise<{ version?: string; build?: string }>;
  exitApp?: () => Promise<void> | void;
  addListener?: (
    eventName: string,
    listenerFunc: (event: Record<string, unknown>) => void
  ) => Promise<CapacitorListenerHandle> | CapacitorListenerHandle;
}

export interface CapacitorBrowserPlugin {
  open?: (options: { url: string; presentationStyle?: string }) => Promise<void>;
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
