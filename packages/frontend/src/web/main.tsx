import { lazy, Suspense, useEffect, useMemo } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { getQueryClient } from '@/lib/api/query-client';
import { ProductAuthGate } from '@/components/auth/product-auth-gate';
import { AppearanceSync } from '@/components/nav/appearance-sync';
import { EntryShell } from '@/components/nav/entry-shell';
import { FavoriteFeedbackNotice } from '@/components/characters/favorite-feedback-notice';
import { AgeGateHost } from '@/components/legal/age-gate';
import MainLayout from '@/app/(main)/layout';
import { LoginSheetHost } from '@/components/auth/login-sheet';
import { guestScreenFor } from '@/components/auth/guest-screens';
import { useHasGuestChat, useIsGuest } from '@/lib/auth/session';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';
import { usePathname, useRouter, useSearchParams } from './navigation';
import { matchWebRoute } from './routes';
import { webDocumentTitle } from './document-title';
import { ErrorBoundary } from '@sentry/react';
import { PagePerfTracker } from '@/lib/perf/PagePerfTracker';
import { initializeEngineeringTelemetry } from '@/lib/perf/grafana';
import { afterFirstScreen } from '@/lib/after-first-screen';
import { ensureEntryPhaseWatching, useEntryBackgroundReady } from '@/lib/entry-phase';
import { isEmbeddedTest } from '@/lib/embedded-test';
import { bindNavigationQuietWindow } from '@/lib/navigation-quiet-window';
import '@/lib/sentry/initialize';
import '@/app/globals.css';
import '@/app/desktop.css';
import { readBrowserLandingPath } from '@/lib/landing-route';
import { detectRuntimeClientSurface } from '@/lib/policy/runtime-surface';
import { AndroidShellHost } from '@/components/native/android-shell-host';

const DeferredEntryEffects = lazy(() =>
  import('@/app/deferred-entry-effects').then((module) => ({
    default: module.DeferredEntryEffects,
  }))
);

const EntryNotificationHost = lazy(() =>
  import('@/components/notifications/entry-notification-host').then((module) => ({
    default: module.EntryNotificationHost,
  }))
);
const GrowthPrompts = lazy(() =>
  import('@/components/growth/growth-prompt-host').then((module) => ({
    default: module.GrowthPromptHost,
  }))
);
const BackgroundReplyHost = lazy(() =>
  import('@/components/background-reply/background-reply-host').then((module) => ({
    default: module.BackgroundReplyHost,
  }))
);
const CreatorAssistantHost = lazy(() =>
  import('@/components/creator-assistant/creator-assistant-host').then((module) => ({
    default: module.CreatorAssistantHost,
  }))
);
const PlayerAssistantHost = lazy(() =>
  import('@/components/player-assistant/player-assistant-host').then((module) => ({
    default: module.PlayerAssistantHost,
  }))
);

function BusinessEffects() {
  const path = usePathname();
  const ready = useEntryBackgroundReady(false);
  const guest = useIsGuest();
  const playerAssistantOpen = usePlayerAssistantStore((state) => state.open);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    void afterFirstScreen()
      .then(() => {
        if (cancelled) return;
        return import('@/lib/api/first-token-reports').then(({ bindFirstTokenReportRecovery }) => {
          if (!cancelled) cleanup = bindFirstTokenReportRecovery();
        });
      })
      .catch(() => console.warn('[Startup] Report recovery module unavailable'));
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);
  // 游客没有账号：进群/礼券弹窗、后台回复、入口统计都不跑，省掉一批注定被拦的请求。
  // 编辑页里内嵌的试聊也不跑，外层那一份已经在跑了。
  if (path.startsWith('/auth/') || guest || isEmbeddedTest()) return null;
  if (!ready && !playerAssistantOpen) return null;
  return (
    <Suspense fallback={null}>
      {ready ? (
        <>
          <DeferredEntryEffects startParam="" />
          <EntryNotificationHost />
          <GrowthPrompts />
          <BackgroundReplyHost />
          <CreatorAssistantHost />
        </>
      ) : null}
      {ready || playerAssistantOpen ? <PlayerAssistantHost /> : null}
    </Suspense>
  );
}

function Screen() {
  const pathname = usePathname();
  const search = useSearchParams();
  const searchParams = useMemo(() => {
    const result: Record<string, string | string[]> = {};
    for (const key of search.keys()) {
      const values = search.getAll(key);
      result[key] = values.length > 1 ? values : values[0]!;
    }
    return result;
  }, [search]);
  const router = useRouter();
  const route = useMemo(() => matchWebRoute(pathname), [pathname]);
  const guest = useIsGuest();
  const guestChat = useHasGuestChat();
  const guestScreen = guest ? guestScreenFor(pathname, guestChat) : null;
  const Component = route?.Component ?? null;
  const retired = pathname === '/watch' || /^\/dramas\/[^/]+/.test(pathname);
  useEffect(() => {
    document.title = webDocumentTitle(route?.path);
  }, [route]);
  useEffect(() => {
    if (pathname === '/') router.replace(readBrowserLandingPath());
    if (retired) router.replace('/dramas');
  }, [pathname, retired, router]);
  if (retired) return null;
  if (!Component)
    return (
      <main className="grid min-h-dvh place-items-center">
        <a href="/characters">页面不存在 · 返回秘境</a>
      </main>
    );
  const screen = guestScreen ?? (
    <Suspense
      fallback={
        <div role="status" className="p-8 text-center">
          正在加载…
        </div>
      }
    >
      <Component params={route?.params ?? {}} searchParams={searchParams} />
    </Suspense>
  );
  return pathname.startsWith('/auth/') ||
    pathname.startsWith('/chat/') ||
    pathname.startsWith('/legal/') ? (
    screen
  ) : (
    <MainLayout>{screen}</MainLayout>
  );
}

function App() {
  const pathname = usePathname();
  const shellPathname = pathname === '/' ? readBrowserLandingPath() : pathname;
  useEffect(() => bindNavigationQuietWindow(), []);
  // 放在根级初始化工程遥测，避免登录门禁（ProductAuthGate）或游客态阻塞 Web 端上报队列冲洗。
  useEffect(() => {
    if (isEmbeddedTest()) return;
    let cancelled = false;
    void afterFirstScreen().then(() => {
      if (!cancelled) void initializeEngineeringTelemetry();
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <QueryClientProvider client={getQueryClient()}>
      <AppearanceSync telegramReady={false} />
      {isEmbeddedTest() ? null : <PagePerfTracker pathname={pathname} />}
      <ErrorBoundary
        fallback={
          <main className="grid min-h-dvh place-items-center p-8">
            <button onClick={() => window.location.reload()}>页面加载失败，点击重新加载</button>
          </main>
        }
      >
        <ProductAuthGate
          landingPathname={shellPathname}
          pending={
            pathname.startsWith('/auth/') ? undefined : <EntryShell pathname={shellPathname} />
          }
        >
          <Screen />
          <FavoriteFeedbackNotice />
          <AgeGateHost />
          <BusinessEffects />
          <LoginSheetHost />
          <AndroidShellHost />
        </ProductAuthGate>
      </ErrorBoundary>
    </QueryClientProvider>
  );
}

document.documentElement.dataset.surface =
  detectRuntimeClientSurface() === 'android' ? 'android' : 'web';
ensureEntryPhaseWatching();
createRoot(document.getElementById('root')!).render(<App />);
