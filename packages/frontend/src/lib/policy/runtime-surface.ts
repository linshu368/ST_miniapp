import { parseClientSurface, type ClientSurface } from '@miniapp/shared';
import { getRawInitData } from '@/lib/telegram/auth';

interface CapacitorGlobal {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
  };
}

/** 仅在 Capacitor Android 原生壳内返回 true；普通移动浏览器与 Telegram WebView 均返回 false。 */
export function isAndroidNativeHost(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as CapacitorGlobal).Capacitor;
  return Boolean(cap?.isNativePlatform?.() && cap?.getPlatform?.() === 'android');
}

/** 统一运行端判定真源：避免 defaults.ts、env-tags.ts 与入口文件各自漂移。 */
export function detectRuntimeClientSurface(): ClientSurface {
  if (Boolean(getRawInitData())) return 'telegram';
  if (isAndroidNativeHost()) return 'android';
  const fromEnv = parseClientSurface(process.env.NEXT_PUBLIC_APP_SURFACE);
  if (fromEnv) return fromEnv;
  if (typeof document !== 'undefined') {
    const fromDom = parseClientSurface(document.documentElement?.dataset?.surface);
    if (fromDom) return fromDom;
  }
  return 'telegram';
}

export function isStandaloneSpaSurface(surface = detectRuntimeClientSurface()): boolean {
  return surface === 'web' || surface === 'android';
}
