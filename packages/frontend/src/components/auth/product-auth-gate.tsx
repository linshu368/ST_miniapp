'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useProductSession } from '@/lib/api/auth';
import {
  isTelegramHost,
  isWebGuestSurface,
  safeAuthReturn,
  useProductAuth,
} from '@/lib/auth/session';
import { useUserProfileStore } from '@/stores/user-profile-store';
import { Button } from '@/components/ui/button';
import { getRawInitData } from '@/lib/telegram/auth';
import { parseTelegramUser } from '@/lib/telegram/user';
import { setProductSentryUser, setTelegramUser } from '@/lib/sentry/client';

export function ProductAuthGate({
  children,
  pending,
  landingPathname,
}: {
  children: ReactNode;
  pending?: ReactNode;
  landingPathname?: string;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const telegram = isTelegramHost();
  const allowWebGuest = !telegram && isWebGuestSurface();
  const authPage = pathname.startsWith('/auth/');
  // Launch payloads and storage scopes are client-readable. Verify before mounting private readers.
  const session = useProductSession(true);
  useStartupRoutePrefetch(landingPathname ?? pathname, telegram, session.isPending);
  const refetchSession = session.refetch;
  const current = useProductAuth((state) => state.session);
  const setSession = useProductAuth((state) => state.setSession);
  const guest = useProductAuth((state) => state.guest);

  useEffect(() => {
    const onChange = (event: StorageEvent) => {
      if (!telegram && (event.key === 'st_auth_changed' || event.key === 'st_auth_owner'))
        window.location.reload();
    };
    window.addEventListener('storage', onChange);
    return () => window.removeEventListener('storage', onChange);
  }, [telegram]);

  useEffect(() => {
    const expired = () => {
      if (!telegram) void refetchSession();
    };
    window.addEventListener('st_auth_expired', expired);
    return () => window.removeEventListener('st_auth_expired', expired);
  }, [telegram, refetchSession]);

  useEffect(() => {
    if (session.isSuccess) {
      if (current && session.data && current.userId !== session.data.userId) {
        window.location.reload();
        return;
      }
      setSession(session.data);
      if (session.data) {
        try {
          if (telegram) {
            const tgId = parseTelegramUser(getRawInitData()).id;
            setTelegramUser(tgId);
            setProductSentryUser({
              userId: session.data.userId,
              authMethod: 'telegram_init_data',
              telegramUserId: tgId,
            });
          } else {
            setProductSentryUser({
              userId: session.data.userId,
              authMethod:
                session.data.method === 'email'
                  ? 'email'
                  : session.data.method === 'guest'
                    ? 'guest'
                    : 'telegram_oidc',
            });
            if (localStorage.getItem('st_auth_owner') !== session.data.userId)
              localStorage.setItem('st_auth_owner', session.data.userId);
          }
        } catch {
          /* Storage is optional; foreground session validation still applies. */
        }
        useUserProfileStore.getState().hydrate();
        // 游客临时身份还没账号，登录页照常显示。
        if (authPage && session.data.method !== 'guest')
          router.replace(safeAuthReturn(params.get('returnTo')));
      } else {
        setProductSentryUser(null);
        // 用着用着登录失效（别处改了密码、30 天没来）：整页刷新成游客，丢掉页面里的私人数据。
        if (!telegram && current) window.location.reload();
      }
    }
  }, [telegram, authPage, session.isSuccess, session.data, current, setSession, router, params]);

  if (session.isError)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <p role="alert">暂时无法确认登录状态，请检查网络后重试。</p>
        <Button onClick={() => void session.refetch()}>重试</Button>
      </main>
    );
  if (!allowWebGuest && !authPage && session.isSuccess && !session.data)
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <p role="alert">Telegram 登录已失效，请重新打开小程序。</p>
        <Button onClick={() => void session.refetch()}>重新验证</Button>
      </main>
    );
  // Web 没登录也照常渲染（游客模式）：能看的都能看，实际操作由请求守卫 / requireAccount 弹登录。
  if (allowWebGuest && session.isSuccess && !session.data && guest) return children;
  if (
    (!authPage || session.data?.method === 'guest') &&
    session.data &&
    current?.userId === session.data.userId
  )
    return children;
  return pending ?? <AuthLoading />;
}

/**
 * 冷启动期间与 /api/auth/session 并行预热首屏数据，避免鉴权完成前网络空闲：
 * - /characters：三端均预取纯公开大厅头（credentials: 'omit'），不涉及任何私人身份；
 * - /chats：仅在 Telegram 端已拿到签名 rawInitData 时预热会话列表；私人 UI 仍严格等待会话确认后才挂载，
 *   Web/Android 游客态绝不提前发需鉴权请求，避免误触发 401 / st_auth_expired。
 */
function useStartupRoutePrefetch(targetPath: string, telegram: boolean, pendingAuth: boolean) {
  const queryClient = useQueryClient();
  const prefetchedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingAuth || prefetchedRef.current === targetPath) return;
    if (targetPath === '/characters') {
      prefetchedRef.current = targetPath;
      void import('@/lib/api/characters')
        .then(({ prefetchPublicLobbyHead }) => prefetchPublicLobbyHead(queryClient))
        .catch(() => {});
    } else if (targetPath === '/chats' && telegram && getRawInitData()) {
      prefetchedRef.current = targetPath;
      void import('@/lib/api/conversations')
        .then(({ prefetchConversationsList }) => prefetchConversationsList(queryClient))
        .catch(() => {});
    }
  }, [targetPath, telegram, pendingAuth, queryClient]);
}

function AuthLoading() {
  return (
    <main className="grid min-h-dvh place-items-center text-sm text-muted-foreground" role="status">
      正在确认登录状态…
    </main>
  );
}
