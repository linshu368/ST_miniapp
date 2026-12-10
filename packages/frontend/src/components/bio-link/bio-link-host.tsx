'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BioLinkState, BioLinkStatusData } from '@miniapp/shared';

import { RewardToast } from '@/components/growth/reward-toast';
import { useBioLinkCheckMutation, useBioLinkStatusQuery } from '@/lib/api/bio-link';
import { modelCatalogKeys } from '@/lib/api/models';
import { notificationKeys } from '@/lib/api/notifications';
import { paymentKeys } from '@/lib/api/payment';
import { useBioLinkSheet } from '@/lib/bio-link/sheet-store';
import { useHaptic } from '@/lib/telegram';

import { BioLinkSheet } from './bio-link-sheet';

const TOAST_MS = 2400;

/**
 * 简介挂链接的后台宿主（挂在增长弹窗宿主里，入口后台阶段之后才加载）：
 * - 每次打开读一次状态：当天第一次检测到挂着自动到账、上次之后的拉新奖励，都在顶部提示一次；
 * - 复制抽屉全局只有这一份；复制过还没挂上的，回到前台自动检测一次（不在也重新打开抽屉）。
 */
export function BioLinkHost() {
  const queryClient = useQueryClient();
  const { notification } = useHaptic();
  const status = useBioLinkStatusQuery();
  const check = useBioLinkCheckMutation();
  const { open, awaitingReturn, close, settle } = useBioLinkSheet();
  const [outcome, setOutcome] = useState<BioLinkState | null>(null);
  const [toasts, setToasts] = useState<string[]>([]);
  const handled = useRef<BioLinkStatusData | null>(null);
  const sheetOpen = useRef(open);
  sheetOpen.current = open;

  useEffect(() => {
    if (open) setOutcome(null);
  }, [open]);

  // 每份新结果只处理一次：发了星尘、有新的拉新到账就提示并刷新相关缓存。
  useEffect(() => {
    const data = status.data;
    if (!data || handled.current === data) return;
    handled.current = data;
    const next: string[] = [];
    if (data.granted_credits > 0) {
      next.push(
        sheetOpen.current
          ? `挂上了 · +${data.granted_credits} 星尘`
          : `简介奖励已自动到账 · +${data.granted_credits} 星尘`
      );
      void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
    }
    if (data.new_invite_rewards.count > 0 && data.new_invite_rewards.free_chat_days > 0) {
      next.push(`拉新奖励到账 · 免费畅聊 +${data.new_invite_rewards.free_chat_days} 天`);
      void queryClient.invalidateQueries({ queryKey: modelCatalogKeys.detail });
      void queryClient.invalidateQueries({ queryKey: notificationKeys.unread });
    }
    if (next.length > 0) {
      notification('success');
      setToasts((current) => [...current, ...next]);
    }
    if (data.state === 'linked' && sheetOpen.current) settle();
  }, [status.data, queryClient, notification, settle]);

  const runCheck = useCallback(() => {
    if (check.isPending) return;
    check.mutate(undefined, {
      onSuccess: (data) => setOutcome(data.state),
      onError: () => setOutcome('unknown'),
    });
  }, [check]);

  // 复制后去 TG 改简介再回来：自动检测一次。已经挂上的不再打扰。
  useEffect(() => {
    if (!awaitingReturn) return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (status.data?.state === 'linked') return;
      if (!useBioLinkSheet.getState().open) useBioLinkSheet.setState({ open: true });
      runCheck();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [awaitingReturn, status.data?.state, runCheck]);

  useEffect(() => {
    if (toasts.length === 0) return;
    const timer = window.setTimeout(() => setToasts((current) => current.slice(1)), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toasts]);

  return (
    <>
      {status.data?.enabled ? (
        <BioLinkSheet
          open={open}
          status={status.data}
          checking={check.isPending}
          outcome={outcome}
          onCheck={runCheck}
          onClose={close}
        />
      ) : null}
      <RewardToast message={toasts[0] ?? null} />
    </>
  );
}
