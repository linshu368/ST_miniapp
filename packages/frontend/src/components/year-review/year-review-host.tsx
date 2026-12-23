'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';

import { isEntryNotificationRoute } from '@/components/notifications/entry-notification-host';
import { notificationKeys, useEntryNotificationDigestQuery } from '@/lib/api/notifications';
import { recordYearReviewEvent } from '@/lib/api/year-review';
import { useIsGuest } from '@/lib/auth/session';
import { claimPromptSlot } from '@/lib/growth/prompt-visit';
import { canKeepMedia, dropYearReviewMedia, yearReviewMedia } from '@/lib/year-review/media-store';
import { setYearReviewOpen, useYearReviewOpen } from '@/lib/year-review/open-store';

const YearReviewPlayer = dynamic(
  () => import('./year-review-player').then((module) => module.YearReviewPlayer),
  { ssr: false }
);

const SETTLE_MS = 500;
const RETRY_MS = 900;
/** 只在刚打开 App 这几秒里浮现；有别的弹窗或正在输入，过了就等下次打开 */
const ENTRANCE_MS = 6_000;
/** 只在这几页下载；聊天、看小说、创作时一律不下 */
const CALM_ROUTES = new Set(['/characters', '/chats', '/novels', '/profile']);
/** 换页或回到前台后，先让页面和图片走 */
const CALM_AFTER_MS = 5_000;
/** 活动 2027-01-16 结束，之后顺手清掉用户本机的素材 */
const CLEANUP_AFTER = Date.parse('2027-01-16T00:00:00+08:00');

function savesData(): boolean {
  const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
  return connection?.saveData === true;
}

function isCalmMoment(): boolean {
  if (document.visibilityState !== 'visible') return false;
  if (document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return false;
  return !document.querySelector('[role="dialog"], [role="alertdialog"]');
}

/**
 * 打开 App 这一刻素材是不是已经都在本机。
 * 不在就趁用户闲着慢慢下，这次也不再返回 true：下好了等下次打开再浮现，不打断正在用的人。
 */
function useMediaReady(manifestUrl: string | undefined, pathname: string | null): boolean {
  const [readyUrl, setReadyUrl] = useState<string>();
  const ready = manifestUrl !== undefined && readyUrl === manifestUrl;

  useEffect(() => {
    if (!manifestUrl) return;
    let live = true;
    const store = yearReviewMedia(manifestUrl);
    store
      .complete()
      .then(async (complete) => {
        if (complete && live) setReadyUrl(manifestUrl);
        else if (!complete && !savesData()) await store.all();
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [manifestUrl]);

  // 离开这几页、切到后台：立刻停手。回来再等几秒接着下。
  useEffect(() => {
    if (!manifestUrl || ready || !CALM_ROUTES.has(pathname ?? '')) return;
    const store = yearReviewMedia(manifestUrl);
    let timer: number | undefined;
    const settle = () => {
      window.clearTimeout(timer);
      store.setCalm(false);
      if (!document.hidden) timer = window.setTimeout(() => store.setCalm(true), CALM_AFTER_MS);
    };
    settle();
    document.addEventListener('visibilitychange', settle);
    return () => {
      document.removeEventListener('visibilitychange', settle);
      window.clearTimeout(timer);
      store.setCalm(false);
    };
  }, [manifestUrl, pathname, ready]);
  return ready;
}

/**
 * 2026 年终回顾：开放前悄悄把素材下好；开放后打开 App 时，全屏浮现一次。
 * 资格、数字、有没有看过都随进场摘要带回，不多发请求。
 */
export function YearReviewHost() {
  const pathname = usePathname();
  const guest = useIsGuest();
  const client = useQueryClient();
  const known = client.getQueryData(notificationKeys.entryDigest) !== undefined;
  const onTab = isEntryNotificationRoute(pathname);
  const entry = useEntryNotificationDigestQuery(!guest && !known && onTab).data?.year_review;
  const open = useYearReviewOpen();
  const mountedAt = useRef(performance.now());
  const shown = useRef(false);

  const due = Boolean(entry?.auto_show && entry.stats);
  // 看过的人不再占流量；开放前只有存得住才值得先下。
  const wanted = entry && (due || (!entry.stats && canKeepMedia()));
  const ready = useMediaReady(wanted ? entry.manifest_url : undefined, pathname);

  useEffect(() => {
    if (Date.now() >= CLEANUP_AFTER) void dropYearReviewMedia();
  }, []);

  useEffect(() => {
    if (!due || !ready || !onTab || open || shown.current) return;
    const justOpened = () => performance.now() - mountedAt.current <= ENTRANCE_MS;
    if (!justOpened() || !claimPromptSlot()) return;
    let timer = window.setTimeout(function present() {
      if (!justOpened()) return;
      if (!isCalmMoment()) {
        timer = window.setTimeout(present, RETRY_MS);
        return;
      }
      shown.current = true;
      setYearReviewOpen(true);
      void recordYearReviewEvent('shown');
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [due, onTab, open, ready]);

  const close = useCallback(() => setYearReviewOpen(false), []);
  const entered = useCallback(() => void recordYearReviewEvent('entered'), []);
  const finished = useCallback(() => void recordYearReviewEvent('finished'), []);

  if (!open || !entry?.stats) return null;
  return (
    <YearReviewPlayer
      store={yearReviewMedia(entry.manifest_url)}
      stats={entry.stats}
      onEntered={entered}
      onFinished={finished}
      onClose={close}
    />
  );
}
