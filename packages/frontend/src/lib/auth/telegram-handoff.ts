'use client';

import { ApiClientError } from '@/lib/api/client';
import { confirmCookieSession, exchangeTelegramHandoffApi } from '@/lib/api/auth';
import { finishAuthNavigation, safeAuthReturn } from './session';

export const ANDROID_AUTH_RETURN_EVENT = 'st_android_auth_returned';

const PENDING_HANDOFF_KEY = 'st_tg_handoff_pending';
const HANDOFF_TTL_MS = 5 * 60_000;
const HANDOFF_ID_RE = /^[A-Za-z0-9_-]{43}$/;

export interface PendingTelegramHandoff {
  handoffId: string;
  returnTo: string;
  startedAt: number;
}

export type TelegramHandoffExchangeOutcome =
  | { status: 'none' }
  | { status: 'pending' }
  | { status: 'completed' }
  | { status: 'expired'; message: string }
  | { status: 'error'; message: string };

let inflightExchange: Promise<TelegramHandoffExchangeOutcome> | null = null;

/** 仅存非敏感 handoffId（密钥留在 HttpOnly Cookie），支持 Android 后台进程被杀后冷启自动续接登录。 */
export function savePendingTelegramHandoff(input: { handoffId: string; returnTo: string }): void {
  if (typeof window === 'undefined' || !HANDOFF_ID_RE.test(input.handoffId)) return;
  const payload: PendingTelegramHandoff = {
    handoffId: input.handoffId,
    returnTo: safeAuthReturn(input.returnTo),
    startedAt: Date.now(),
  };
  try {
    window.localStorage.setItem(PENDING_HANDOFF_KEY, JSON.stringify(payload));
  } catch {
    /* Storage is optional; active foreground dialog still holds state. */
  }
}

export function readPendingTelegramHandoff(now = Date.now()): PendingTelegramHandoff | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PENDING_HANDOFF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingTelegramHandoff> | null;
    if (
      !parsed ||
      typeof parsed.handoffId !== 'string' ||
      !HANDOFF_ID_RE.test(parsed.handoffId) ||
      typeof parsed.startedAt !== 'number' ||
      !Number.isFinite(parsed.startedAt) ||
      now - parsed.startedAt > HANDOFF_TTL_MS
    ) {
      window.localStorage.removeItem(PENDING_HANDOFF_KEY);
      return null;
    }
    return {
      handoffId: parsed.handoffId,
      returnTo: safeAuthReturn(parsed.returnTo),
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

export function clearPendingTelegramHandoff(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PENDING_HANDOFF_KEY);
  } catch {
    /* ignore */
  }
}

/** 严格解析 mijing://auth-return?status=ok|error 回跳链接。 */
export function parseAndroidAuthReturn(rawUrl: string): { status: 'ok' | 'error' } | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'mijing:' || parsed.hostname !== 'auth-return') return null;
    return { status: parsed.searchParams.get('status') === 'error' ? 'error' : 'ok' };
  } catch {
    return null;
  }
}

async function runExchange(
  pending: PendingTelegramHandoff
): Promise<TelegramHandoffExchangeOutcome> {
  try {
    const result = await exchangeTelegramHandoffApi(pending.handoffId);
    if (result.status === 'pending') {
      return { status: 'pending' };
    }
    await confirmCookieSession();
    clearPendingTelegramHandoff();
    finishAuthNavigation(result.returnTo || pending.returnTo);
    return { status: 'completed' };
  } catch (error) {
    if (error instanceof ApiClientError && (error.status === 400 || error.status === 401)) {
      clearPendingTelegramHandoff();
      return {
        status: 'expired',
        message: error.message || 'Telegram 登录已失效，请重新发起登录',
      };
    }
    return {
      status: 'error',
      message:
        error instanceof ApiClientError && error.message
          ? error.message
          : '暂时无法确认 Telegram 登录状态，请稍后重试',
    };
  }
}

/**
 * single-flight 换票入口：appStateChange、browserFinished、Deep Link 与手动按钮可能同时触发，
 * 复用同一在途请求避免并发第二次触发误判失效。
 */
export function exchangePendingTelegramHandoff(
  explicit?: Pick<PendingTelegramHandoff, 'handoffId' | 'returnTo'>
): Promise<TelegramHandoffExchangeOutcome> {
  const pending = explicit
    ? {
        handoffId: explicit.handoffId,
        returnTo: safeAuthReturn(explicit.returnTo),
        startedAt: Date.now(),
      }
    : readPendingTelegramHandoff();
  if (!pending) return Promise.resolve({ status: 'none' });
  if (inflightExchange) return inflightExchange;
  const promise = runExchange(pending).finally(() => {
    if (inflightExchange === promise) inflightExchange = null;
  });
  inflightExchange = promise;
  return promise;
}
