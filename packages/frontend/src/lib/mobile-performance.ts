'use client';

import { useEffect, useState } from 'react';

import { getTelegramPlatform } from '@/lib/perf/env-tags';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';

export type MobilePlatformGroup = 'android' | 'ios' | 'other';
export type PrimaryNavigationRoute =
  | '/novels'
  | '/chats'
  | '/characters'
  | '/creation'
  | '/profile';

interface ListBudget {
  initialRenderCount: number;
  renderBatchSize: number;
  renderMoreRootMargin: string;
  eagerImageCount: number;
  highPriorityImageCount: number;
}

export interface MobilePerformancePolicy {
  platform: MobilePlatformGroup;
  backgroundRoutePrefetchLimit: 1 | 2;
  lobbyRequestTimeoutMs: number;
  characters: ListBudget;
  imagePlaza: {
    list: ListBudget;
    feedImageWidths: readonly number[];
    feedImageQuality: number;
    studioImageWidths: readonly number[];
    studioImageQuality: number;
    videoActivationRootMargin: string;
  };
  routeWarmupOrder: ReadonlyArray<PrimaryNavigationRoute>;
}

const IMAGE_PLAZA_FEED_WIDTHS = [240, 360, 480] as const;
const IMAGE_PLAZA_STUDIO_WIDTHS = [320, 480, 720] as const;

const POLICIES: Record<MobilePlatformGroup, MobilePerformancePolicy> = {
  android: {
    platform: 'android',
    // 80%+ 老用户落地 /chats；设为 2 以便空闲时同时预热 /characters 与 /profile，压降 /profile Android 4.57s 导航尾延迟。
    backgroundRoutePrefetchLimit: 2,
    // 截止时间含排队等关键槽；最新/分类/搜索要下载全量目录，弱网或开 VPN 时常超过数秒，过短会直接报错。
    lobbyRequestTimeoutMs: 20_000,
    characters: {
      initialRenderCount: 4,
      renderBatchSize: 4,
      renderMoreRootMargin: '200px',
      eagerImageCount: 1,
      highPriorityImageCount: 1,
    },
    imagePlaza: {
      list: {
        initialRenderCount: 6,
        renderBatchSize: 6,
        renderMoreRootMargin: '160px',
        eagerImageCount: 2,
        highPriorityImageCount: 1,
      },
      feedImageWidths: IMAGE_PLAZA_FEED_WIDTHS,
      feedImageQuality: 64,
      studioImageWidths: IMAGE_PLAZA_STUDIO_WIDTHS,
      studioImageQuality: 70,
      videoActivationRootMargin: '160px',
    },
    routeWarmupOrder: ['/characters', '/profile', '/chats', '/novels', '/creation'],
  },
  ios: {
    platform: 'ios',
    backgroundRoutePrefetchLimit: 2,
    lobbyRequestTimeoutMs: 20_000,
    characters: {
      initialRenderCount: 4,
      renderBatchSize: 6,
      renderMoreRootMargin: '250px',
      eagerImageCount: 2,
      highPriorityImageCount: 1,
    },
    imagePlaza: {
      list: {
        initialRenderCount: 6,
        renderBatchSize: 8,
        renderMoreRootMargin: '220px',
        eagerImageCount: 2,
        highPriorityImageCount: 1,
      },
      feedImageWidths: IMAGE_PLAZA_FEED_WIDTHS,
      feedImageQuality: 66,
      studioImageWidths: IMAGE_PLAZA_STUDIO_WIDTHS,
      studioImageQuality: 72,
      videoActivationRootMargin: '240px',
    },
    routeWarmupOrder: ['/profile', '/characters', '/chats', '/novels', '/creation'],
  },
  other: {
    platform: 'other',
    backgroundRoutePrefetchLimit: 2,
    lobbyRequestTimeoutMs: 20_000,
    characters: {
      // Hydration starts on this shared policy before Telegram exposes the platform.
      // Keep it aligned with mobile so cached lists never mount six cards first.
      initialRenderCount: 4,
      renderBatchSize: 8,
      renderMoreRootMargin: '300px',
      eagerImageCount: 2,
      highPriorityImageCount: 1,
    },
    imagePlaza: {
      list: {
        initialRenderCount: 6,
        renderBatchSize: 8,
        renderMoreRootMargin: '300px',
        eagerImageCount: 2,
        highPriorityImageCount: 1,
      },
      feedImageWidths: IMAGE_PLAZA_FEED_WIDTHS,
      feedImageQuality: 68,
      studioImageWidths: IMAGE_PLAZA_STUDIO_WIDTHS,
      studioImageQuality: 72,
      videoActivationRootMargin: '320px',
    },
    routeWarmupOrder: ['/novels', '/characters', '/chats', '/profile', '/creation'],
  },
};

export function mobilePlatformGroup(platform: string): MobilePlatformGroup {
  if (platform === 'android' || platform === 'android_x') return 'android';
  if (platform === 'ios') return 'ios';
  if (platform === 'unknown' && typeof window !== 'undefined') {
    // 禁止读取 localStorage/sessionStorage（遥测脱敏路径会调用），仅用原生壳/构建常量/UA 兜底。
    if (process.env.NEXT_PUBLIC_APP_SURFACE === 'android' || isAndroidNativeHost()) {
      return 'android';
    }
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/Android/i.test(ua)) return 'android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  }
  return 'other';
}

/**
 * Keep platform tuning bounded and deterministic. It is resource scheduling only:
 * business data, cache ownership, and route semantics remain shared across clients.
 */
export function getMobilePerformancePolicy(
  platform = getTelegramPlatform()
): MobilePerformancePolicy {
  return POLICIES[mobilePlatformGroup(platform)];
}

/** Keep the server and hydration pass on the same conservative policy, then specialize. */
export function useMobilePerformancePolicy(): MobilePerformancePolicy {
  const [platform, setPlatform] = useState('unknown');
  useEffect(() => setPlatform(getTelegramPlatform()), []);
  return getMobilePerformancePolicy(platform);
}
