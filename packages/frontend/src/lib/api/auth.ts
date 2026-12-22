import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AuthConfirmation,
  TelegramHandoffExchangeData,
  TelegramLoginMode,
  TelegramLoginStartData,
  EmailCredentials,
  EmailCodeRequest,
  EmailCodeAccepted,
  EmailPasswordSet,
  EmailSignin,
  ProductAuthCapabilities,
  ProductSession,
} from '@miniapp/shared';
import { API_URL, apiClient, ApiClientError } from './client';
import { useClientPolicy } from './client-policy';
import { currentClientSurface } from '@/lib/policy/defaults';
import { useProductAuth } from '@/lib/auth/session';
import { getRawInitData } from '@/lib/telegram/auth';
import {
  canExchangeTelegramCookie,
  canUseTelegramCookieGet,
  disableTelegramCookieMode,
  getTelegramUserId,
  markTelegramCookieReady,
} from '@/lib/auth/telegram-cookie-session';

export const productSessionKey = ['product-auth', 'session'] as const;

async function fetchStandardSession(
  signal?: AbortSignal,
  forceInitData?: true
): Promise<ProductSession | null> {
  try {
    return await apiClient<ProductSession>('/api/auth/session', {
      signal,
      transportRetry: false,
      ...(forceInitData ? { forceInitData } : {}),
    });
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 401) return null;
    throw error;
  }
}

/**
 * 同站 Telegram Mini App 冷启会话获取：
 * 1. 已记录同号 Cookie 时直接走 Simple GET /api/auth/session（0 预检），并核对 telegramUserId 防串号；
 * 2. 首访、Cookie 失效或切换 TG 账号时调 POST /api/auth/telegram/miniapp-session 换取 30 天 HttpOnly Cookie；
 * 3. 若滚动发布期间后端尚无换票路由或来源被拒，自动锁定回退 X-Init-Data，保障零中断。
 */
export async function fetchProductSession(signal?: AbortSignal): Promise<ProductSession | null> {
  const rawInitData = getRawInitData();
  if (!canExchangeTelegramCookie(rawInitData, API_URL)) {
    return fetchStandardSession(signal);
  }
  const tgUserId = getTelegramUserId(rawInitData);
  if (!tgUserId) return fetchStandardSession(signal);

  if (canUseTelegramCookieGet(rawInitData, API_URL)) {
    const existing = await fetchStandardSession(signal);
    if (existing && existing.method === 'telegram' && existing.telegramUserId === tgUserId) {
      markTelegramCookieReady(tgUserId);
      return existing;
    }
  }

  try {
    const exchanged = await apiClient<ProductSession>('/api/auth/telegram/miniapp-session', {
      method: 'POST',
      signal,
      transportRetry: false,
      forceInitData: true,
      includeCredentials: true,
    });
    markTelegramCookieReady(tgUserId);
    return exchanged;
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.status === 401) return null;
      if (
        error.status === 403 ||
        error.status === 404 ||
        error.status === 405 ||
        error.status >= 500
      ) {
        disableTelegramCookieMode();
        return fetchStandardSession(signal, true);
      }
    }
    throw error;
  }
}

export function useProductSession(enabled: boolean) {
  return useQuery({
    queryKey: productSessionKey,
    enabled,
    queryFn: ({ signal }) => fetchProductSession(signal),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useAuthCapabilities() {
  const policy = useClientPolicy(currentClientSurface());
  return { ...policy, data: policy.data?.authentication as ProductAuthCapabilities | undefined };
}

export function useEmailCode() {
  return useMutation({
    mutationFn: (body: EmailCodeRequest) =>
      apiClient<EmailCodeAccepted>('/api/auth/email/code', {
        method: 'POST',
        body: JSON.stringify(body),
        transportRetry: false,
      }),
    retry: false,
  });
}

/** 接口说登录成功还不够：浏览器可能拒收 Cookie（隐私模式、第三方限制），要再确认一次会话。 */
export async function confirmCookieSession(): Promise<ProductSession> {
  try {
    return await apiClient<ProductSession>('/api/auth/session', { transportRetry: false });
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 401)
      throw new ApiClientError(
        '浏览器没能保存登录状态，请允许本站 Cookie 后重试',
        401,
        'COOKIE_SESSION_REQUIRED'
      );
    throw error;
  }
}

/** 邮箱 + 验证码登录；新邮箱即注册。 */
export function useEmailSignin() {
  return useMutation({
    mutationFn: async (body: EmailSignin) => {
      const session = await apiClient<ProductSession>('/api/auth/email/signin', {
        method: 'POST',
        body: JSON.stringify(body),
        transportRetry: false,
      });
      await confirmCookieSession();
      return session;
    },
    retry: false,
  });
}

/** 邮箱 + 密码登录（在 App 里设过密码的老用户）。 */
export function useEmailPasswordLogin() {
  return useMutation({
    mutationFn: async (body: EmailCredentials) => {
      const session = await apiClient<ProductSession>('/api/auth/email/login', {
        method: 'POST',
        body: JSON.stringify(body),
        transportRetry: false,
      });
      await confirmCookieSession();
      return session;
    },
    retry: false,
  });
}

/** 已登录邮箱账号设置/修改密码；成功后本机已重签会话，其他设备需要重新登录。 */
export function useSetEmailPassword() {
  return useMutation({
    mutationFn: (body: EmailPasswordSet) =>
      apiClient<AuthConfirmation>('/api/auth/email/password', {
        method: 'POST',
        body: JSON.stringify(body),
        transportRetry: false,
      }),
    retry: false,
  });
}

export function useLogout() {
  return useMutation({
    mutationFn: () => apiClient('/api/auth/logout', { method: 'POST', transportRetry: false }),
    retry: false,
  });
}

export function useTelegramLogin() {
  return useMutation({
    mutationFn: (input: string | { returnTo: string; mode?: TelegramLoginMode }) => {
      const body = typeof input === 'string' ? { returnTo: input } : input;
      return apiClient<TelegramLoginStartData>('/api/auth/telegram/start', {
        method: 'POST',
        body: JSON.stringify(body),
        transportRetry: false,
      });
    },
    retry: false,
  });
}

/** Android App 切回前台后使用 WebView 绑定 Cookie 换取正式会话。 */
export function exchangeTelegramHandoffApi(
  handoffId: string
): Promise<TelegramHandoffExchangeData> {
  return apiClient<TelegramHandoffExchangeData>('/api/auth/telegram/exchange', {
    method: 'POST',
    body: JSON.stringify({ handoffId }),
    transportRetry: false,
  });
}

/**
 * 「先以游客身份聊聊」：建临时身份（本机已有就复用），再确认浏览器存下了 Cookie。
 * 别的标签页刚好登录了账号时直接整页刷新，按账号进。
 */
export function useStartGuestChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await apiClient<ProductSession>('/api/auth/guest', {
        method: 'POST',
        transportRetry: false,
      });
      return confirmCookieSession();
    },
    onSuccess: (session) => {
      if (session.method !== 'guest') {
        window.location.reload();
        return;
      }
      queryClient.setQueryData(productSessionKey, session);
      useProductAuth.getState().setSession(session);
    },
    retry: false,
  });
}
