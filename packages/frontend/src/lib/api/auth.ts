import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AuthConfirmation,
  TelegramLoginStartData,
  EmailCredentials,
  EmailCodeRequest,
  EmailCodeAccepted,
  EmailPasswordSet,
  EmailSignin,
  ProductAuthCapabilities,
  ProductSession,
} from '@miniapp/shared';
import { apiClient, ApiClientError } from './client';
import { useClientPolicy } from './client-policy';
import { useProductAuth } from '@/lib/auth/session';
import { bindWebUserAttribution, trackWebFunnel } from '@/lib/growth/web-growth';

export const productSessionKey = ['product-auth', 'session'] as const;

export function useProductSession(enabled: boolean) {
  return useQuery({
    queryKey: productSessionKey,
    enabled,
    queryFn: async ({ signal }) => {
      try {
        return await apiClient<ProductSession>('/api/auth/session', {
          signal,
          transportRetry: false,
        });
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

export function useAuthCapabilities() {
  const policy = useClientPolicy('web');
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
    onSuccess: () => {
      trackWebFunnel('email_code_sent');
    },
    retry: false,
  });
}

/** 接口说登录成功还不够：浏览器可能拒收 Cookie（隐私模式、第三方限制），要再确认一次会话。 */
async function confirmCookieSession(): Promise<ProductSession> {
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
      await bindWebUserAttribution(session.userId, 'registered');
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
      await bindWebUserAttribution(session.userId, 'registered');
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
    mutationFn: (returnTo: string) =>
      apiClient<TelegramLoginStartData>('/api/auth/telegram/start', {
        method: 'POST',
        body: JSON.stringify({ returnTo }),
        transportRetry: false,
      }),
    retry: false,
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
      void bindWebUserAttribution(session.userId, 'guest');
    },
    retry: false,
  });
}
