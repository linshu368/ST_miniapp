'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  isFreeZoneModelId,
  type GetGrowthPromptsData,
  type GetModelCatalogData,
  type GrowthPrompt,
} from '@miniapp/shared';

import { useCommunityEntryQuery } from '@/lib/api/community';
import { recordGrowthPromptEvent, useGrowthPromptsQuery } from '@/lib/api/growth-prompts';
import { modelCatalogKeys } from '@/lib/api/models';
import { notificationKeys } from '@/lib/api/notifications';
import { claimPromptSlot, isPromptSlotTaken, useRoundsThisVisit } from '@/lib/growth/prompt-visit';
import { copyAndOpenBioSheet } from '@/lib/bio-link/sheet-store';
import { useHaptic } from '@/lib/telegram';
import { openTelegramCommunity } from '@/lib/telegram/hooks';

import { BioLinkHost } from '@/components/bio-link/bio-link-host';

import { GrowthPromptCard } from './growth-prompt-card';
import { RewardToast } from './reward-toast';
import { VipFreeZoneCard } from './vip-free-zone-card';
import { VipRenewalCard } from './vip-renewal-card';

/** 回复写完、换页或数据刚到之后，留一点空让用户看完再弹。 */
const SETTLE_MS = 1500;
const TOAST_MS = 2400;
const PROMPT_ROUTES = new Set(['/characters', '/chats', '/novels', '/profile']);

function isPromptRoute(pathname: string): boolean {
  return PROMPT_ROUTES.has(pathname) || /^\/chat\/[^/]+$/.test(pathname);
}

/** 平静时刻：页面在前台、不在打字、没有别的弹层。 */
function isCalmMoment(pathname: string): boolean {
  if (document.visibilityState !== 'visible' || !isPromptRoute(pathname)) return false;
  if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return false;
  return !document.querySelector('[role="dialog"], [role="alertdialog"]');
}

/**
 * 「刚结束」类 VIP 弹窗底部的切换提示：从缓存里的模型目录看用户此刻被切到了哪一档。
 * 目录还没拉过就写笼统的说法。
 */
function paidSwitchNote(queryClient: QueryClient): string {
  const catalogs = queryClient.getQueriesData<GetModelCatalogData>({
    queryKey: modelCatalogKeys.detail,
  });
  for (const [, data] of catalogs) {
    if (!data || isFreeZoneModelId(data.selected_model_id)) continue;
    const tier = data.catalog.tiers.find((entry) =>
      entry.models.some((model) => model.id === data.selected_model_id)
    );
    if (!tier) continue;
    const credits = tier.payable_credits ?? tier.original_credits;
    return `已切换到${tier.label}模型继续聊${credits !== undefined ? ` · 每轮 ${credits} 星尘` : ''}`;
  }
  return '已切换到付费模型继续聊';
}

export function pickGrowthPrompt(
  data: GetGrowthPromptsData,
  roundsThisVisit: number
): GrowthPrompt | null {
  const rounds = data.total_rounds + roundsThisVisit;
  return data.prompts.find((prompt) => rounds >= prompt.at_rounds) ?? null;
}

/**
 * 增长弹窗宿主（进群 / VIP / 简介挂链接 / VIP 临期续费）：入口后台阶段之后才挂载，每次打开只取一次资格，之后按「服务端轮数 + 本次新完成的轮数」
 * 判断时机。同一次打开最多弹一个（与新人创作邀请共用一个位）。
 */
export function GrowthPromptHost() {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { impact, notification } = useHaptic();
  const prompts = useGrowthPromptsQuery(true);
  const roundsThisVisit = useRoundsThisVisit();
  const [active, setActive] = useState<GrowthPrompt | null>(null);
  const [fallbackHandle, setFallbackHandle] = useState<string | null>(null);
  const [watchReward, setWatchReward] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!prompts.data || active || isPromptSlotTaken()) return;
    const candidate = pickGrowthPrompt(prompts.data, roundsThisVisit);
    if (!candidate) return;
    const timer = window.setTimeout(() => {
      if (!isCalmMoment(pathname) || !claimPromptSlot()) return;
      setActive(candidate);
      impact('light');
      void recordGrowthPromptEvent(candidate.kind, 'shown');
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [prompts.data, roundsThisVisit, pathname, active, impact]);

  const close = useCallback(() => {
    setActive(null);
    setFallbackHandle(null);
  }, []);

  const dismiss = useCallback(() => {
    if (active) void recordGrowthPromptEvent(active.kind, 'dismissed');
    close();
  }, [active, close]);

  const accept = useCallback(() => {
    if (!active) return;
    if (active.kind === 'bio_link') {
      // 复制要在点击的同步栈里，先于任何异步
      copyAndOpenBioSheet(active.bio_text);
      void recordGrowthPromptEvent(active.kind, 'accepted');
      close();
      return;
    }
    void recordGrowthPromptEvent(active.kind, 'accepted');
    if (active.kind === 'vip' || active.kind === 'vip_renewal') {
      close();
      const returnTo = `${window.location.pathname}${window.location.search}`;
      router.push(`/vip?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }
    if (!openTelegramCommunity(active.telegram_url)) {
      setFallbackHandle(active.fallback_handle);
      return;
    }
    close();
    setWatchReward(true);
  }, [active, close, router]);

  const openFirstRecharge = useCallback(() => {
    if (!active) return;
    void recordGrowthPromptEvent(active.kind, 'accepted');
    close();
    const returnTo = `${window.location.pathname}${window.location.search}`;
    router.push(`/profile/recharge?returnTo=${encodeURIComponent(returnTo)}`);
  }, [active, close, router]);

  const onRewarded = useCallback(
    (days: number) => {
      setWatchReward(false);
      notification('success');
      setToast(`免费畅聊 +${days} 天`);
      // 畅聊栏目按新的开放时间刷新（体验期内进群的，到体验结束才显示进群福利）
      void queryClient.invalidateQueries({ queryKey: modelCatalogKeys.detail });
      void queryClient.invalidateQueries({ queryKey: notificationKeys.unread });
    },
    [notification, queryClient]
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <>
      {active?.kind === 'vip_renewal' ? (
        <VipRenewalCard prompt={active} onAccept={accept} onDismiss={dismiss} />
      ) : active?.kind === 'vip' && active.context ? (
        <VipFreeZoneCard
          prompt={active}
          context={active.context}
          switchNote={active.context === 'vip_day' ? null : paidSwitchNote(queryClient)}
          onAccept={accept}
          onFirstRecharge={active.first_recharge_cta ? openFirstRecharge : undefined}
          onDismiss={dismiss}
        />
      ) : active ? (
        <GrowthPromptCard
          prompt={active}
          fallbackHandle={fallbackHandle}
          onAccept={accept}
          onDismiss={dismiss}
        />
      ) : null}
      {watchReward ? <CommunityRewardWatcher onRewarded={onRewarded} /> : null}
      <RewardToast message={toast} />
      <BioLinkHost />
    </>
  );
}

/**
 * 点了进群之后才启用社群入口查询：未领奖时它每 15 秒、以及回到前台时刷新，
 * 用户在群里点完「加入」回来，很快就能看到到账提示。
 */
function CommunityRewardWatcher({ onRewarded }: { onRewarded: (days: number) => void }) {
  const entry = useCommunityEntryQuery({ enabled: true });
  const status = entry.data?.claim_status;
  const days = entry.data?.reward_days ?? 3;
  // 进群卡只发给未领奖的人，所以这里看到 rewarded 就是刚到账。
  useEffect(() => {
    if (status === 'rewarded') onRewarded(days);
  }, [status, days, onRewarded]);
  return null;
}
