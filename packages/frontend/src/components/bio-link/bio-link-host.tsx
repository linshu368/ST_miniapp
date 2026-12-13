'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BioLinkState, BioLinkStatusData } from '@miniapp/shared';

import { RewardToast } from '@/components/growth/reward-toast';
import {
  useBioLinkCheckMutation,
  useBioLinkClaimMutation,
  useBioLinkStatusQuery,
} from '@/lib/api/bio-link';
import { modelCatalogKeys } from '@/lib/api/models';
import { notificationKeys } from '@/lib/api/notifications';
import { paymentKeys } from '@/lib/api/payment';
import { copyBioText, useBioLinkSheet } from '@/lib/bio-link/sheet-store';
import { useHaptic } from '@/lib/telegram';

import { BioLinkSheet } from './bio-link-sheet';

const TOAST_MS = 2400;

/**
 * 简介挂链接的后台宿主（挂在增长弹窗宿主里，入口后台阶段之后才加载）：
 * - 每次打开读一次状态：只提示上次之后新到账的拉新畅聊；星尘改为手动领取，不再打开即自动提示；
 * - 统一承接抽屉与手动领取反馈提示；复制过还没挂上的，回到前台自动检测一次，挂上后切到星尘池视图方便首次领取。
 */
export function BioLinkHost() {
  const queryClient = useQueryClient();
  const { notification } = useHaptic();
  const status = useBioLinkStatusQuery();
  const check = useBioLinkCheckMutation();
  const claim = useBioLinkClaimMutation();
  const { open, awaitingReturn, copiedJustNow, close, markCopied, clearAwaitingReturn } =
    useBioLinkSheet();
  const [outcome, setOutcome] = useState<BioLinkState | null>(null);
  const [toasts, setToasts] = useState<string[]>([]);
  const handled = useRef<BioLinkStatusData | null>(null);

  useEffect(() => {
    if (open) setOutcome(null);
  }, [open]);

  // 每份新结果只处理一次：手动领取入账或有新的拉新畅聊到账时提示并刷新缓存。
  useEffect(() => {
    const data = status.data;
    if (!data || handled.current === data) return;
    handled.current = data;
    const next: string[] = [];
    if (data.claimed_credits > 0) {
      next.push(`已领取 · +${data.claimed_credits} 星尘`);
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
    if (data.state === 'linked' && awaitingReturn) {
      clearAwaitingReturn();
    }
  }, [status.data, queryClient, notification, awaitingReturn, clearAwaitingReturn]);

  const runCheck = useCallback(() => {
    if (check.isPending) return;
    check.mutate(undefined, {
      onSuccess: (data) => {
        setOutcome(data.state);
        if (data.state === 'linked') {
          clearAwaitingReturn();
          if (data.pending_credits > 0) {
            notification('success');
            setToasts((current) => [
              ...current,
              `简介已挂上 · 可领取 ${data.pending_credits} 星尘`,
            ]);
          }
        }
      },
      onError: () => setOutcome('unknown'),
    });
  }, [check, clearAwaitingReturn, notification]);

  const runClaim = useCallback(() => {
    if (claim.isPending) return;
    claim.mutate(undefined, {
      onSuccess: (data) => {
        if (data.state !== 'linked') setOutcome(data.state);
      },
    });
  }, [claim]);

  const runCopy = useCallback(() => {
    const bioText = status.data?.bio_text;
    if (!bioText) return;
    copyBioText(bioText);
    if (status.data?.state !== 'linked') {
      markCopied();
    }
    setToasts((current) => [...current, '已复制']);
  }, [status.data?.bio_text, status.data?.state, markCopied]);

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
          copiedJustNow={copiedJustNow}
          checking={check.isPending}
          claiming={claim.isPending}
          claimFailed={claim.isError}
          outcome={outcome}
          onCopy={runCopy}
          onCheck={runCheck}
          onClaim={runClaim}
          onClose={close}
        />
      ) : null}
      <RewardToast message={toasts[0] ?? null} />
    </>
  );
}
