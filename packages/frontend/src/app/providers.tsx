'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSelectedLayoutSegments } from 'next/navigation';
import { QueryClientProvider } from '@tanstack/react-query';

import { FavoriteFeedbackNotice } from '@/components/characters/favorite-feedback-notice';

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
import { observeStartupShell } from '@/lib/perf/startup-timing';
import { markStartupPhase } from '@/lib/perf/startup-phases';
import { loadDeferredTracing, loadSessionReplay, setTelegramUser } from '@/lib/sentry/client';
import { getRawInitData } from '@/lib/telegram/auth';
import { initTelegramSdk } from '@/lib/telegram/init';
import {
  getTelegramStartParam,
  rememberInviteStartParam,
  PAYMENT_RETURN_PREFIX,
  stripSensitiveTelegramLaunchParamsFromLocation,
} from '@/lib/telegram/launch-url';
import { parseTelegramUser } from '@/lib/telegram/user';
import { useUserProfileStore } from '@/stores/user-profile-store';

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
  const pathname = usePathname();
  const segments = useSelectedLayoutSegments();
  const shellPathname = resolveEntryPathname(pathname, segments);
  const [entryPathname] = useState(shellPathname);
  const router = useRouter();
  // Mount business readers only after Next synchronizes the temporary root alias.
  const businessReady = telegramReady && pathname !== '/';
  const [showQueryDevtools, setShowQueryDevtools] = useState(false);
  const hydrateUserProfile = useUserProfileStore((s) => s.hydrate);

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
    entryStartParam.current = getTelegramStartParam(rawInitData);
    rememberInviteStartParam(entryStartParam.current);
    const telegramUser = parseTelegramUser(rawInitData);
    setTelegramUser(telegramUser.id);
    stripSensitiveTelegramLaunchParamsFromLocation();
    // 录屏 SDK 是动态 chunk + 持续 DOM 采集，冷启动时会和首屏图片、列表请求抢带宽与主线程；
    // 等首屏结束（有 4s 硬上限）再加载。采样率不变，只是首屏几秒不在录。
    void afterFirstScreen().then(() => {
      void loadDeferredTracing();
      void loadSessionReplay();
    });
    // 入场分波兜底：无大厅/聊天 mark 时最迟 8s 仍放行 enrich/background。
    ensureEntryPhaseWatching();
    // initTelegramSdk 是同步副作用,initData 在它跑完后立即可读;
    // hydrate 把 telegram first_name + localStorage 覆盖合成 displayName
    hydrateUserProfile();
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
  }, [hydrateUserProfile, entryPathname, router]);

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
      {businessReady ? <PaymentReturnRedirect startParam={entryStartParam.current} /> : null}
      {businessReady && backgroundReady ? (
        <DeferredEntryEffects startParam={entryStartParam.current} />
      ) : null}
      {/* Keep the real landing watchdog running even while a History fallback is pending. */}
      {telegramReady ? <PagePerfTracker pathname={shellPathname} /> : null}
      <div data-startup-shell className="min-h-screen">
        {businessReady ? children : <EntryShell pathname={shellPathname} />}
      </div>
      {businessReady ? <FavoriteFeedbackNotice /> : null}
      {businessReady && backgroundReady ? <GrowthPromptHost /> : null}
      {businessReady && backgroundReady ? <BackgroundReplyHost /> : null}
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
    }
  }, [router, startParam]);

  return null;
}
