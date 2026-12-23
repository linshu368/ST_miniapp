'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSelectedLayoutSegments } from 'next/navigation';
import { QueryClientProvider } from '@tanstack/react-query';

import { ProductAuthGate } from '@/components/auth/product-auth-gate';
import { FavoriteFeedbackNotice } from '@/components/characters/favorite-feedback-notice';
import { AgeGateHost } from '@/components/legal/age-gate';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';

import { AppearanceSync } from '@/components/nav/appearance-sync';
import { EntryShell } from '@/components/nav/entry-shell';
import {
  canonicalizeLandingPath,
  entryPathname as resolveEntryPathname,
} from '@/lib/landing-route';
import { afterFirstScreen } from '@/lib/after-first-screen';
import { ensureEntryPhaseWatching, useEntryBackgroundReady } from '@/lib/entry-phase';
import { bindNavigationQuietWindow } from '@/lib/navigation-quiet-window';
import { getQueryClient } from '@/lib/api/query-client';
import { PagePerfTracker } from '@/lib/perf/PagePerfTracker';
import { initializeEngineeringTelemetry } from '@/lib/perf/grafana';
import { observeStartupShell } from '@/lib/perf/startup-timing';
import { markStartupPhase } from '@/lib/perf/startup-phases';
import { loadDeferredTracing, loadSessionReplay } from '@/lib/sentry/client';
import { getRawInitData } from '@/lib/telegram/auth';
import { initTelegramSdk } from '@/lib/telegram/init';
import {
  getTelegramStartParam,
  rememberInviteStartParam,
  PAYMENT_RETURN_PREFIX,
  stripSensitiveTelegramLaunchParamsFromLocation,
} from '@/lib/telegram/launch-url';
import {
  CONTINUATION_LINK_QUERY_KEY,
  CONTINUATION_START_PARAM_PREFIX,
  parseContinuationLinkId,
} from '@miniapp/shared';

const DeferredEntryEffects = dynamic(
  () =>
    import('./deferred-entry-effects')
      .then((module) => module.DeferredEntryEffects)
      .catch(() => {
        console.warn('[Startup] Deferred attribution module unavailable');
        return function DeferredEntryEffectsUnavailable() {
          return null;
        };
      }),
  { ssr: false }
);
// 老用户回访公告与通知弹窗：入口后台阶段之后才加载，不占首屏。
const EntryNotificationHost = dynamic(
  () =>
    import('@/components/notifications/entry-notification-host')
      .then((module) => module.EntryNotificationHost)
      .catch(() => {
        console.warn('[Startup] Entry notification module unavailable');
        return function EntryNotificationHostUnavailable() {
          return null;
        };
      }),
  { ssr: false }
);
// 2026 年终回顾：入口后台阶段之后才加载，不占首屏。
const YearReviewHost = dynamic(
  () =>
    import('@/components/year-review/year-review-host')
      .then((module) => module.YearReviewHost)
      .catch(() => {
        console.warn('[Startup] Year review module unavailable');
        return function YearReviewHostUnavailable() {
          return null;
        };
      }),
  { ssr: false }
);
// 进群 / VIP 增长弹窗：入口后台阶段之后才加载，不占首屏。
const GrowthPromptHost = dynamic(
  () =>
    import('@/components/growth/growth-prompt-host')
      .then((module) => module.GrowthPromptHost)
      .catch(() => {
        console.warn('[Startup] Growth prompt module unavailable');
        return function GrowthPromptHostUnavailable() {
          return null;
        };
      }),
  { ssr: false }
);
// 离开对话后的后台回复胶囊与一次性引导：同样在入口后台阶段之后才加载。
const BackgroundReplyHost = dynamic(
  () =>
    import('@/components/background-reply/background-reply-host')
      .then((module) => module.BackgroundReplyHost)
      .catch(() => {
        console.warn('[Startup] Background reply module unavailable');
        return function BackgroundReplyHostUnavailable() {
          return null;
        };
      }),
  { ssr: false }
);
// 写卡助手与玩法助手非首屏关键内容：动态拆包并推迟到入口后台阶段（玩法助手若被手动点开则即时挂载）。
const CreatorAssistantHost = dynamic(
  () =>
    import('@/components/creator-assistant/creator-assistant-host')
      .then((module) => module.CreatorAssistantHost)
      .catch(() => {
        console.warn('[Startup] Creator assistant module unavailable');
        return function CreatorAssistantHostUnavailable() {
          return null;
        };
      }),
  { ssr: false }
);
const PlayerAssistantHost = dynamic(
  () =>
    import('@/components/player-assistant/player-assistant-host')
      .then((module) => module.PlayerAssistantHost)
      .catch(() => {
        console.warn('[Startup] Player assistant module unavailable');
        return function PlayerAssistantHostUnavailable() {
          return null;
        };
      }),
  { ssr: false }
);
const ReactQueryDevtools = dynamic(
  () => import('@tanstack/react-query-devtools').then((module) => module.ReactQueryDevtools),
  { ssr: false }
);

markStartupPhase('providers_loaded');

export function Providers({ children }: { children: React.ReactNode }) {
  markStartupPhase('first_render');
  const [queryClient] = useState(() => getQueryClient());
  const [telegramReady, setTelegramReady] = useState(false);
  const entryStartParam = useRef('');
  // Attribution is a startup task: later navigation must not unmount and replay it.
  const backgroundReady = useEntryBackgroundReady(false);
  const playerAssistantOpen = usePlayerAssistantStore((state) => state.open);
  const pathname = usePathname();
  const segments = useSelectedLayoutSegments();
  const shellPathname = resolveEntryPathname(pathname, segments);
  const [entryPathname] = useState(shellPathname);
  const router = useRouter();
  // Mount business readers only after Next synchronizes the temporary root alias.
  const businessReady = telegramReady && pathname !== '/';
  const [showQueryDevtools, setShowQueryDevtools] = useState(false);

  useEffect(() => bindNavigationQuietWindow(), []);

  useEffect(() => {
    // 调试浮标会挡住手机预览的发送按钮，开发时显式用 ?devtools=1 开启。
    setShowQueryDevtools(
      process.env.NODE_ENV === 'development' &&
        new URLSearchParams(window.location.search).get('devtools') === '1'
    );
    markStartupPhase('init_start');
    initTelegramSdk();
    markStartupPhase('telegram_initialized');
    const rawInitData = getRawInitData();
    // Next.js 入口承载 Telegram MiniApp，统一复用 runtime-surface，不因 initData 暂缺错标成 web 导致误入游客态。
    document.documentElement.dataset.surface =
      process.env.NEXT_PUBLIC_APP_SURFACE === 'web'
        ? 'web'
        : process.env.NEXT_PUBLIC_APP_SURFACE === 'android'
          ? 'android'
          : 'telegram';
    entryStartParam.current = getTelegramStartParam(rawInitData);
    rememberInviteStartParam(entryStartParam.current);
    stripSensitiveTelegramLaunchParamsFromLocation();
    // 录屏 SDK 与 Faro SDK 延后到首屏完成（硬上限 4s）后动态加载，避免与首屏请求/图片抢带宽与主线程。
    void afterFirstScreen().then(() => {
      void initializeEngineeringTelemetry();
      void loadDeferredTracing();
      void loadSessionReplay();
    });
    // 入场分波兜底：无大厅/聊天 mark 时最迟 8s 仍放行 enrich/background。
    ensureEntryPhaseWatching();
    // SDK 初始化同步完成；私人资料仍由 ProductAuthGate 在后端验签后恢复。
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (!canonicalizeLandingPath(entryPathname)) {
        // Keep the SDK's in-memory identity if a sandbox rejects native History.
        router.replace(entryPathname + window.location.search + window.location.hash);
      }
      markStartupPhase('bootstrap_finished');
      setTelegramReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [entryPathname, router]);

  useEffect(() => {
    if (!telegramReady) return;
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
  }, [telegramReady]);

  useEffect(() => {
    if (telegramReady) return observeStartupShell(entryPathname);
  }, [telegramReady, entryPathname]);

  return (
    <QueryClientProvider client={queryClient}>
      <AppearanceSync telegramReady={telegramReady} />
      <div data-startup-shell className="min-h-screen">
        <Suspense fallback={<EntryShell pathname={shellPathname} />}>
          <ProductAuthGate
            landingPathname={shellPathname}
            pending={<EntryShell pathname={shellPathname} />}
          >
            {businessReady ? <PaymentReturnRedirect startParam={entryStartParam.current} /> : null}
            {businessReady && backgroundReady ? (
              <DeferredEntryEffects startParam={entryStartParam.current} />
            ) : null}
            {/* Keep the real landing watchdog running even while a History fallback is pending. */}
            {telegramReady ? <PagePerfTracker pathname={shellPathname} /> : null}
            {businessReady ? children : <EntryShell pathname={shellPathname} />}
            {businessReady ? <FavoriteFeedbackNotice /> : null}
            {businessReady && backgroundReady ? <CreatorAssistantHost /> : null}
            {businessReady && (backgroundReady || playerAssistantOpen) ? (
              <PlayerAssistantHost />
            ) : null}
            {businessReady ? <AgeGateHost /> : null}
            {businessReady && backgroundReady ? <EntryNotificationHost /> : null}
            {businessReady && backgroundReady ? <YearReviewHost /> : null}
            {businessReady && backgroundReady ? <GrowthPromptHost /> : null}
            {businessReady && backgroundReady ? <BackgroundReplyHost /> : null}
          </ProductAuthGate>
        </Suspense>
      </div>
      {showQueryDevtools ? <ReactQueryDevtools initialIsOpen={false} /> : null}
    </QueryClientProvider>
  );
}

function PaymentReturnRedirect({ startParam }: { startParam: string }) {
  const router = useRouter();

  useEffect(() => {
    if (startParam === 'payment_return') {
      router.replace('/profile/orders?payment=returned');
    } else if (startParam.startsWith(PAYMENT_RETURN_PREFIX)) {
      const orderId = startParam.slice(PAYMENT_RETURN_PREFIX.length);
      if (orderId && orderId.length <= 200 && /^[A-Za-z0-9_-]+$/.test(orderId)) {
        router.replace(`/profile/recharge/${encodeURIComponent(orderId)}?payment=returned`);
      }
    } else if (startParam.startsWith(CONTINUATION_START_PARAM_PREFIX)) {
      // 好友发来的续章：落到大厅并打开这张续章的详情。
      const id = parseContinuationLinkId(startParam);
      if (id) router.replace(`/characters?${CONTINUATION_LINK_QUERY_KEY}=${id}`);
    }
  }, [router, startParam]);

  return null;
}
