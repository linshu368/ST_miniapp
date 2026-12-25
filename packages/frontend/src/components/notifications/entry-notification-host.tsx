'use client';

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type {
  EntryNotificationDigestData,
  FeedbackCampaignPrompt,
  NotificationItem,
} from '@miniapp/shared';

import {
  useEntryNotificationDigestQuery,
  useMarkNotificationsReadMutation,
} from '@/lib/api/notifications';
import { accountScope, useIsGuest } from '@/lib/auth/session';
import { selectPendingFeedbackPrompts } from '@/lib/feedback/entry-selection';
import { claimPromptSlot, isPromptSlotTaken } from '@/lib/growth/prompt-visit';
import {
  isReturningUserForLaunch,
  readEntryNoticeSeenState,
  recordEntryPopupDismissed,
  selectEntryPopupContent,
  type EntryPopupSelection,
} from '@/lib/notifications/entry-popup-state';
import { currentClientSurface } from '@/lib/policy/defaults';
import { useHaptic } from '@/lib/telegram';
import { RewardToast } from '@/components/growth/reward-toast';

import { EntryNotificationDialog } from './entry-notification-dialog';

const FeedbackCampaignDialog = lazy(() =>
  import('@/components/feedback/feedback-campaign-dialog').then((mod) => ({
    default: mod.FeedbackCampaignDialog,
  }))
);

/** 略早于增长弹窗（1500ms）抢占本次打开的唯一弹窗位，避免公告/问卷与营销弹窗撞车。 */
const SETTLE_MS = 650;
const REWARD_TOAST_MS = 3_200;
const MAX_CALM_RETRIES = 8;
const CALM_RETRY_MS = 1_500;
const ELIGIBLE_EXACT_ROUTES = new Set([
  '/characters',
  '/chats',
  '/novels',
  '/create',
  '/creation',
  '/profile',
]);

export function isEntryNotificationRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return ELIGIBLE_EXACT_ROUTES.has(pathname);
}

function isCalmMoment(pathname: string | null): boolean {
  if (document.visibilityState !== 'visible' || !isEntryNotificationRoute(pathname)) return false;
  if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return false;
  return !document.querySelector('[role="dialog"], [role="alertdialog"]');
}

async function claimFeedbackForLaunch(
  prompts: readonly FeedbackCampaignPrompt[]
): Promise<FeedbackCampaignPrompt[]> {
  try {
    const { claimFeedbackShown } = await import('@/lib/api/feedback-campaigns');
    const result = await claimFeedbackShown({
      surface: currentClientSurface(),
      campaign_ids: prompts.map((item) => item.id),
    });
    const claimedSet = new Set(result.claimed_ids);
    return prompts.filter((item) => claimedSet.has(item.id));
  } catch {
    return [];
  }
}

type PendingLaunchCandidate =
  | { kind: 'feedback'; prompts: FeedbackCampaignPrompt[] }
  | { kind: 'notice'; selection: EntryPopupSelection };

function resolveLaunchCandidate(
  digest: EntryNotificationDigestData
): PendingLaunchCandidate | null {
  const feedbackPrompts = selectPendingFeedbackPrompts(digest);
  if (feedbackPrompts) return { kind: 'feedback', prompts: feedbackPrompts };

  const scope = accountScope();
  if (!isReturningUserForLaunch(scope, digest.account_created_at)) return null;
  const selection = selectEntryPopupContent(digest, readEntryNoticeSeenState(scope));
  return selection ? { kind: 'notice', selection } : null;
}

function scheduleCalmLaunch(
  pathname: string | null,
  resolvedLaunchRef: React.MutableRefObject<boolean>,
  onClaimed: () => void
): () => void {
  let cancelled = false;
  let attempts = 0;
  let timer: number | undefined;

  const tryPresent = () => {
    if (cancelled || resolvedLaunchRef.current || isPromptSlotTaken()) return;
    if (!isCalmMoment(pathname)) {
      attempts += 1;
      if (attempts <= MAX_CALM_RETRIES) timer = window.setTimeout(tryPresent, CALM_RETRY_MS);
      return;
    }
    if (!claimPromptSlot()) return;
    resolvedLaunchRef.current = true;
    onClaimed();
  };

  timer = window.setTimeout(tryPresent, SETTLE_MS);
  return () => {
    cancelled = true;
    if (timer !== undefined) window.clearTimeout(timer);
  };
}

/**
 * 进站弹窗宿主（定向反馈问卷优先于老用户回访公告，共享本次打开唯一弹窗位）：
 * - 入口后台阶段就绪后挂载，不抢首屏带宽；
 * - 若有命中当前账号与端的待弹定向问卷，绕过老用户判定直接认领并弹出（问卷弹窗按需懒加载）；
 * - 否则按原有老用户回访逻辑呈现官方公告与个人通知；
 * - 与增长弹窗共用本次打开的唯一弹窗位，避让 AgeGate / 登录层 / 输入中状态。
 */
export function EntryNotificationHost() {
  const pathname = usePathname();
  const router = useRouter();
  const guest = useIsGuest();
  const { impact } = useHaptic();
  const markRead = useMarkNotificationsReadMutation();

  const [active, setActive] = useState<EntryPopupSelection | null>(null);
  const [activeFeedback, setActiveFeedback] = useState<FeedbackCampaignPrompt[] | null>(null);
  const [rewardToast, setRewardToast] = useState<string | null>(null);
  const resolvedLaunchRef = useRef(false);
  const dismissingRef = useRef(false);
  const readHistoryIdsRef = useRef<Set<string>>(new Set());

  const queryEnabled = !guest && !resolvedLaunchRef.current && isEntryNotificationRoute(pathname);
  const digest = useEntryNotificationDigestQuery(queryEnabled);

  useEffect(() => {
    if (!rewardToast) return;
    const timer = window.setTimeout(() => setRewardToast(null), REWARD_TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [rewardToast]);

  useEffect(() => {
    if (guest || active || activeFeedback || resolvedLaunchRef.current || !digest.data) return;
    if (isPromptSlotTaken()) return;

    const candidate = resolveLaunchCandidate(digest.data);
    if (!candidate) {
      resolvedLaunchRef.current = true;
      return;
    }

    let unmounted = false;
    const cancelSchedule = scheduleCalmLaunch(pathname, resolvedLaunchRef, () => {
      if (candidate.kind === 'feedback') {
        void claimFeedbackForLaunch(candidate.prompts).then((claimed) => {
          if (unmounted || claimed.length === 0) return;
          setActiveFeedback(claimed);
          impact('light');
        });
        return;
      }
      dismissingRef.current = false;
      readHistoryIdsRef.current = new Set();
      setActive(candidate.selection);
      impact('light');
    });
    return () => {
      unmounted = true;
      cancelSchedule();
    };
  }, [active, activeFeedback, digest.data, guest, impact, pathname]);

  const flushDismiss = useCallback(
    (navigateToCenter: boolean) => {
      if (!active || dismissingRef.current) return;
      dismissingRef.current = true;
      const scope = accountScope();
      const extraIds = [...readHistoryIdsRef.current];
      const allIdsToMark = [...new Set([...active.unread.map((item) => item.id), ...extraIds])];
      recordEntryPopupDismissed(scope, active.unread, extraIds);
      setActive(null);
      if (allIdsToMark.length > 0) markRead.mutate({ ids: allIdsToMark });
      if (navigateToCenter) router.push('/profile/messages');
    },
    [active, markRead, router]
  );

  const handleDismiss = useCallback(() => flushDismiss(false), [flushDismiss]);
  const handleViewAll = useCallback(() => flushDismiss(true), [flushDismiss]);
  const handleReadHistoryItem = useCallback(
    (item: NotificationItem) => {
      if (item.is_read || readHistoryIdsRef.current.has(item.id)) return;
      readHistoryIdsRef.current.add(item.id);
      markRead.mutate({ ids: [item.id] });
    },
    [markRead]
  );
  const handleCloseFeedback = useCallback((toastMessage?: string) => {
    setActiveFeedback(null);
    if (toastMessage) setRewardToast(toastMessage);
  }, []);

  return (
    <>
      {activeFeedback ? (
        <Suspense fallback={null}>
          <FeedbackCampaignDialog prompts={activeFeedback} onClose={handleCloseFeedback} />
        </Suspense>
      ) : null}
      {active ? (
        <EntryNotificationDialog
          unread={active.unread}
          history={active.history}
          onDismiss={handleDismiss}
          onViewAll={handleViewAll}
          onReadHistoryItem={handleReadHistoryItem}
        />
      ) : null}
      <RewardToast message={rewardToast} />
    </>
  );
}
