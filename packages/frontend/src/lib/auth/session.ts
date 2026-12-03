import { create } from 'zustand';
import type { ProductSession } from '@miniapp/shared';
import { getRawInitData } from '@/lib/telegram/auth';
import { parseTelegramUser } from '@/lib/telegram/user';

interface AuthState {
  session: ProductSession | null;
  setSession: (session: ProductSession | null) => void;
}

/** No credentials are stored here or in browser storage. Cookie ownership is server-side. */
export const useProductAuth = create<AuthState>((set) => ({
  session: null,
  setSession: (session) => set({ session }),
}));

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
      !/^\/(characters|creators|chats|chat|watch|dramas|create|creation|profile|vip|wishes)(\/|$)/.test(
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
