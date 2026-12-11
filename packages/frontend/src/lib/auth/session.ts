import { create } from 'zustand';
import type { ProductSession } from '@miniapp/shared';
import { getRawInitData } from '@/lib/telegram/auth';
import { parseTelegramUser } from '@/lib/telegram/user';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';

interface AuthState {
  session: ProductSession | null;
  /**
   * Web 没有账号：游客可以逛公开内容，实际操作弹登录。Telegram 宿主永远不是游客。
   * 选了「先以游客身份聊聊」后 session 是 method='guest' 的临时身份，仍算游客，只是能聊天。
   */
  guest: boolean;
  setSession: (session: ProductSession | null) => void;
}

/**
 * 仅独立 SPA 构建（Web / Android 壳）允许游客态。
 * Telegram MiniApp 宿主（app.themijing.com）未挂载 Web LoginSheetHost，
 * 绝不能因 initData 丢失被误判为游客。
 */
export function isWebGuestSurface(): boolean {
  const surface = process.env.NEXT_PUBLIC_APP_SURFACE;
  return surface === 'web' || surface === 'android' || isAndroidNativeHost();
}

/** No credentials are stored here or in browser storage. Cookie ownership is server-side. */
export const useProductAuth = create<AuthState>((set) => ({
  session: null,
  guest: false,
  setSession: (session) =>
    set({
      session,
      guest: (!session || session.method === 'guest') && !isTelegramHost() && isWebGuestSurface(),
    }),
}));

export function isGuest(): boolean {
  return useProductAuth.getState().guest;
}

export function useIsGuest(): boolean {
  return useProductAuth((state) => state.guest);
}

/** 有游客临时身份（能聊天、但不是账号）。 */
export function hasGuestChat(): boolean {
  return useProductAuth.getState().session?.method === 'guest';
}

export function useHasGuestChat(): boolean {
  return useProductAuth((state) => state.session?.method === 'guest');
}

/** 游客额度用完：第 6 轮起只能注册。 */
export function guestChatExhausted(): boolean {
  const usage = useProductAuth.getState().session?.guestChat;
  return hasGuestChat() && Boolean(usage && (usage.exhausted || usage.used >= usage.limit));
}

export function accountScope(): string {
  const session = useProductAuth.getState().session;
  const id = parseTelegramUser(getRawInitData()).id;
  if (session)
    return session.method === 'telegram' && id ? String(id) : `${session.method}:${session.userId}`;
  return id ? String(id) : 'anonymous';
}

export function isTelegramHost(): boolean {
  return Boolean(getRawInitData());
}

export function hasTelegramIdentity(): boolean {
  return isTelegramHost() || useProductAuth.getState().session?.method === 'telegram';
}

/** Only registered same-origin application paths may survive an authentication round trip. */
export function safeAuthReturn(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u0020]/.test(value))
    return '/characters';
  try {
    const url = new URL(value, 'https://app.invalid');
    if (
      url.origin !== 'https://app.invalid' ||
      url.hash ||
      !/^\/(characters|creators|chats|chat|watch|dramas|novels|create|creation|profile|vip|wishes)(\/|$)/.test(
        url.pathname
      )
    )
      return '/characters';
    return url.pathname + url.search;
  } catch {
    return '/characters';
  }
}

export function finishAuthNavigation(path: string): void {
  // A fresh document discards old Query observers, streams, closures and in-memory drafts.
  try {
    localStorage.setItem('st_auth_changed', String(Date.now()));
  } catch {
    /* optional */
  }
  window.location.replace(safeAuthReturn(path));
}
