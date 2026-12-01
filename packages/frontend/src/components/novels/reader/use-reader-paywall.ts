'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NovelDetail } from '@miniapp/shared';

import {
  novelKeys,
  readCachedChapter,
  refreshNovelAccess,
  useNovelChapterQuery,
} from '@/lib/api/novels';
import type { ReaderPaywall } from './reader-types';

/**
 * 只能试读时的阅读位置换算：试读内位置 × ratio = 全章位置。
 * beyond = 服务端进度在试读之外（会员过期前读到了后面）：这时不覆盖进度，开通后能回到原处。
 */
export interface TrialScale {
  ratio: number;
  beyond: boolean;
}

/**
 * 阅读器的付费墙状态：
 * - 只能试读时先等第 1 章（拿到试读占全章的比例）再定起点；
 * - 读到试读末尾自动弹一次解锁弹窗，之后靠文末入口打开；
 * - 权限变化（解锁、从会员页 / 充值页回来、会员过期）时让章节缓存失效，避免拿着旧版本正文。
 */
export function useReaderPaywall(novelId: string, novel: NovelDetail | undefined) {
  const client = useQueryClient();
  const paywall = novel?.paywall ?? null;
  const locked = paywall?.access === 'trial';
  const trialChapter = useNovelChapterQuery(novelId, 1, locked);
  const [dialog, setDialog] = useState(false);
  const autoShown = useRef(false);

  const trial = trialChapter.data?.trial ?? null;
  let scale: TrialScale | null | undefined = null;
  if (locked) {
    if (!trialChapter.data) scale = trialChapter.isError ? { ratio: 1, beyond: false } : undefined;
    else {
      const ratio = trial && trial.chapter_chars > 0 ? trial.chars / trial.chapter_chars : 1;
      const progress = novel?.progress;
      const beyond = Boolean(
        progress && (progress.chapter_no > 1 || progress.position > ratio + 0.001)
      );
      scale = { ratio, beyond };
    }
  }

  const access = paywall?.access;
  useEffect(() => {
    if (!access) return;
    const cached = readCachedChapter(client, novelId, 1);
    const stale = access === 'trial' ? cached && !cached.trial : cached?.trial;
    if (stale) void client.invalidateQueries({ queryKey: [...novelKeys.all, 'chapter', novelId] });
  }, [access, client, novelId]);

  // 从会员页 / 充值页回来：重新确认权限（详情缓存 30 秒内不会自己刷新）
  useEffect(() => {
    if (!locked) return;
    void refreshNovelAccess(client, novelId);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshNovelAccess(client, novelId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [client, locked, novelId]);

  const open = useCallback(() => setDialog(true), []);
  const reachedEnd = useCallback(() => {
    if (autoShown.current) return;
    autoShown.current = true;
    setDialog(true);
  }, []);
  const viewPaywall = useMemo<ReaderPaywall | null>(
    () => (locked ? { open, reachedEnd } : null),
    [locked, open, reachedEnd]
  );

  return {
    paywall,
    locked,
    scale,
    remainingChars: trial?.remaining_chars ?? null,
    viewPaywall,
    dialog,
    closeDialog: useCallback(() => setDialog(false), []),
  };
}
