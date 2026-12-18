'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BioLinkCheckRequest, BioLinkStatusData } from '@miniapp/shared';
import { apiClient } from './client';
import { paymentKeys } from './payment';
import { useFeature } from '@/lib/policy/use-feature';

export const bioLinkKeys = {
  status: ['bio-link', 'status'] as const,
};

/** 上次看过拉新到账的时间：下次打开只提示这之后到账的。 */
const INVITE_SEEN_KEY = 'bio_link.invite_seen_at';

function readInviteSeenAt(): string | undefined {
  try {
    const value = window.localStorage.getItem(INVITE_SEEN_KEY);
    return value && !Number.isNaN(Date.parse(value)) ? value : undefined;
  } catch {
    return undefined;
  }
}

function writeInviteSeenAt(value: string): void {
  try {
    window.localStorage.setItem(INVITE_SEEN_KEY, value);
  } catch {
    // 无痕模式等写不了：下次打开重复提示一次，可接受。
  }
}

function postBioLinkCheck(body: BioLinkCheckRequest, signal?: AbortSignal) {
  return apiClient<BioLinkStatusData>('/api/bio-link/check', {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
    queuePriority: body.force ? 'normal' : 'background',
  });
}

function postBioLinkClaim() {
  return apiClient<BioLinkStatusData>('/api/bio-link/claim', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

/**
 * 简介挂链接状态：「我的」页那一行、详情抽屉、后台宿主共用一份缓存。
 * 每次打开 App 第一次读时顺带检测（当天巡检确认挂着就不再问 Telegram），并带上次看过的时间取新到账的拉新奖励。
 * 只对邀请功能开放的身份读（TG 小程序与网页版 TG 登录；邮箱账号、游客不读）。
 */
export function useBioLinkStatusQuery({ enabled = true }: { enabled?: boolean } = {}) {
  const inviteFeature = useFeature('profile.invite');
  return useQuery({
    queryKey: bioLinkKeys.status,
    queryFn: async ({ signal }) => {
      const startedAt = new Date().toISOString();
      const since = readInviteSeenAt();
      const data = await postBioLinkCheck(since ? { since } : {}, signal);
      writeInviteSeenAt(startedAt);
      return data;
    },
    enabled: enabled && inviteFeature.enabled,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

/** 复制后回来、手动「检测一下」：跳过服务端短期缓存，结果写回共用缓存。 */
export function useBioLinkCheckMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => postBioLinkCheck({ force: true }),
    onSuccess: (data) => {
      client.setQueryData<BioLinkStatusData>(bioLinkKeys.status, (current) =>
        // 强制检测不带 since，保留上一份里还没提示的拉新到账语义
        current ? { ...data, new_invite_rewards: { count: 0, free_chat_days: 0 } } : data
      );
    },
  });
}

/** 手动点击领取清空星尘池：入账后写回共用缓存并刷新钱包余额。 */
export function useBioLinkClaimMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => postBioLinkClaim(),
    onSuccess: (data) => {
      client.setQueryData<BioLinkStatusData>(bioLinkKeys.status, {
        ...data,
        new_invite_rewards: { count: 0, free_chat_days: 0 },
      });
      if (data.claimed_credits > 0) {
        void client.invalidateQueries({ queryKey: paymentKeys.wallet() });
      }
    },
  });
}
