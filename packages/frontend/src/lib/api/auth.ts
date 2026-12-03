import { useMutation, useQuery } from '@tanstack/react-query';
import type {
  AuthConfirmation,
  TelegramLoginStartData,
  EmailCredentials,
  EmailCodeRequest,
  EmailCodeAccepted,
  EmailRegistration,
  EmailRecovery,
  EmailVerification,
  ProductAuthCapabilities,
  ProductSession,
} from '@miniapp/shared';
import { apiClient, ApiClientError } from './client';
import { useClientPolicy } from './client-policy';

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

type AuthAction =
  | { action: 'login' | 'register'; body: EmailCredentials }
  | { action: 'verify'; body: EmailVerification }
  | { action: 'resend' | 'recovery/start'; body: { email: string } }
  | { action: 'recovery/confirm'; body: EmailRecovery }
  | { action: 'register/confirm'; body: EmailRegistration };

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

export function useEmailAuth() {
  return useMutation({
    mutationFn: async ({ action, body }: AuthAction) => {
      const result = await apiClient<ProductSession | AuthConfirmation>(
        `/api/auth/email/${action}`,
        {
          method: 'POST',
          body: JSON.stringify(body),
          transportRetry: false,
        }
      );
      // A successful password check is insufficient if the browser rejected the session cookie.
      if (action === 'login') {
        try {
          await apiClient<ProductSession>('/api/auth/session', { transportRetry: false });
        } catch (error) {
          if (error instanceof ApiClientError && error.status === 401)
            throw new ApiClientError(
              '浏览器未能保存登录状态，请允许本站 Cookie 后重试',
              401,
              'COOKIE_SESSION_REQUIRED'
            );
          throw error;
        }
      }
      return result;
    },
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
