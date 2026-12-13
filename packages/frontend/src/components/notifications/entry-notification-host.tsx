'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { NotificationItem } from '@miniapp/shared';

import {
  useEntryNotificationDigestQuery,
  useMarkNotificationsReadMutation,
} from '@/lib/api/notifications';
import { accountScope, useIsGuest } from '@/lib/auth/session';
import { claimPromptSlot, isPromptSlotTaken } from '@/lib/growth/prompt-visit';
import {
  isReturningUserForLaunch,
  readEntryNoticeSeenState,
  recordEntryPopupDismissed,
  selectEntryPopupContent,
  type EntryPopupSelection,
} from '@/lib/notifications/entry-popup-state';
import { useHaptic } from '@/lib/telegram';

import { EntryNotificationDialog } from './entry-notification-dialog';

/** 略早于增长弹窗（1500ms）抢占本次打开的唯一弹窗位，避免公告与营销弹窗撞车。 */
const SETTLE_MS = 650;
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

/**
 * 老用户回访公告与通知弹窗宿主：
 * - 入口后台阶段就绪后挂载，不抢首屏带宽；
 * - 首访新用户不打扰，第 2 次起或存量老用户有未读公告/通知时自动弹出；
 * - 合并官方公告与个人通知，直接呈现前 3 条未读，其余往期默认折叠；
 * - 与增长弹窗共用本次打开的唯一弹窗位，且避让 AgeGate / 登录层 / 输入中状态。
 */
export function EntryNotificationHost() {
  const pathname = usePathname();
  const router = useRouter();
  const guest = useIsGuest();
  const { impact } = useHaptic();
  const markRead = useMarkNotificationsReadMutation();

  const [active, setActive] = useState<EntryPopupSelection | null>(null);
  const resolvedLaunchRef = useRef(false);
  const dismissingRef = useRef(false);
  const readHistoryIdsRef = useRef<Set<string>>(new Set());

  const queryEnabled = !guest && !resolvedLaunchRef.current && isEntryNotificationRoute(pathname);
  const digest = useEntryNotificationDigestQuery(queryEnabled);

  useEffect(() => {
    if (guest || active || resolvedLaunchRef.current || !digest.data || isPromptSlotTaken()) return;
    const scope = accountScope();
    if (!isReturningUserForLaunch(scope, digest.data.account_created_at)) {
      resolvedLaunchRef.current = true;
      return;
    }
    const selection = selectEntryPopupContent(digest.data, readEntryNoticeSeenState(scope));
    if (!selection) {
      resolvedLaunchRef.current = true;
      return;
    }

    let cancelled = false;
    let attempts = 0;
    const MAX_CALM_RETRIES = 8;
    const RETRY_MS = 1500;
    let timer: number | undefined;

    const tryPresent = () => {
      if (cancelled || resolvedLaunchRef.current || isPromptSlotTaken()) return;
      if (!isCalmMoment(pathname)) {
        attempts += 1;
        if (attempts <= MAX_CALM_RETRIES) {
          timer = window.setTimeout(tryPresent, RETRY_MS);
        }
        return;
      }
      if (!claimPromptSlot()) return;
      resolvedLaunchRef.current = true;
      dismissingRef.current = false;
      readHistoryIdsRef.current = new Set();
      setActive(selection);
      impact('light');
    };

    timer = window.setTimeout(tryPresent, SETTLE_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [active, digest.data, guest, impact, pathname]);

  const flushDismiss = useCallback(
    (navigateToCenter: boolean) => {
      if (!active || dismissingRef.current) return;
      dismissingRef.current = true;
      const scope = accountScope();
      const extraIds = [...readHistoryIdsRef.current];
      const shownIds = active.unread.map((item) => item.id);
      const allIdsToMark = [...new Set([...shownIds, ...extraIds])];

      recordEntryPopupDismissed(scope, active.unread, extraIds);
      setActive(null);

      if (allIdsToMark.length > 0) {
        markRead.mutate({ ids: allIdsToMark });
      }
      if (navigateToCenter) {
        router.push('/profile/messages');
      }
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

  if (!active) return null;

  return (
    <EntryNotificationDialog
      unread={active.unread}
      history={active.history}
      onDismiss={handleDismiss}
      onViewAll={handleViewAll}
      onReadHistoryItem={handleReadHistoryItem}
    />
  );
}
