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
/** 打开这么久之后才到齐，就算「已经在用了」，等换到下一个主标签页再出现 */
const ENTRANCE_MS = 6_000;
/** 让页面和图片先走 */
const DOWNLOAD_DELAY_MS = 5_000;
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

/** 素材在不在本机；不在就在后台慢慢下，到齐了返回 true。 */
function useMediaReady(manifestUrl: string | undefined): boolean {
  const [readyUrl, setReadyUrl] = useState<string>();
  useEffect(() => {
    if (!manifestUrl || savesData()) return;
    let live = true;
    let timer: number | undefined;
    const store = yearReviewMedia(manifestUrl);
    const done = () => {
      if (live) setReadyUrl(manifestUrl);
    };
    const download = () => void store.all().then(done, () => undefined);
    store.complete().then(
      (complete) => {
        if (complete) done();
        else if (live) timer = window.setTimeout(download, DOWNLOAD_DELAY_MS);
      },
      () => undefined
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [manifestUrl]);
  return manifestUrl !== undefined && readyUrl === manifestUrl;
}

/**
 * 2026 年终回顾：开放前悄悄把素材下好；开放后第一次进主标签页，全屏浮现一次。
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
  const claimed = useRef(false);
  const shown = useRef(false);
  const busyPath = useRef<string | null>();

  const due = Boolean(entry?.auto_show && entry.stats);
  // 看过的人不再占流量；开放前只有存得住才值得先下。
  const wanted = entry && (due || (!entry.stats && canKeepMedia()));
  const ready = useMediaReady(wanted ? entry.manifest_url : undefined);

  useEffect(() => {
    if (Date.now() >= CLEANUP_AFTER) void dropYearReviewMedia();
  }, []);

  useEffect(() => {
    if (!due || !ready || !onTab || open || shown.current) return;
    if (!claimed.current && !claimPromptSlot()) return;
    claimed.current = true;
    if (busyPath.current === undefined)
      busyPath.current = performance.now() - mountedAt.current > ENTRANCE_MS ? pathname : null;
    if (busyPath.current === pathname) return;
    busyPath.current = null;
    let timer = window.setTimeout(function present() {
      if (!isCalmMoment()) {
        timer = window.setTimeout(present, RETRY_MS);
        return;
      }
      shown.current = true;
      setYearReviewOpen(true);
      void recordYearReviewEvent('shown');
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [due, onTab, open, pathname, ready]);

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
